import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { createHash, randomUUID } from "node:crypto";
import dbConnect from "@/lib/mongodb";
import { requirePermission } from "@/lib/require-permission";
import { withAuditLog } from "@/lib/audit-log";
import { loadInventoryItem } from "@/lib/inventory-adjustments";
import { ensureProductUnits, productQuantityAllowed } from "@/lib/product-units";
import ProductUnit from "@/models/ProductUnit";
import { mainProductionCost } from "@/lib/main-production-cost";
import { manilaDateString, startOfDayManila } from "@/lib/date-utils";
import Batch from "@/models/MainProductionBatch";
import Product from "@/models/Product";
import Bodega from "@/models/BodegaProduct";
import StandardPacking from "@/models/StandardPacking";
import GroceryLedger from "@/models/InventoryTransaction";
import BodegaLedger from "@/models/BodegaStockTransaction";
import Expense from "@/models/Expense";
import { mainProductionHistoryQuery } from "@/lib/main-production-history";
import { mainProductionOutput, mainProductionStockQuantity } from "@/lib/main-production-output";

export async function GET(req: NextRequest) {
  const { response, session: auth } = await requirePermission(["slicing.view", "slicing.manage"]); if (response) return response;
  await dbConnect();
  await ensureProductUnits();
  const units = await ProductUnit.find({ isActive: true }).select("code allowsDecimal").lean();
  let query;
  try { query = mainProductionHistoryQuery(req.nextUrl.searchParams); }
  catch (error) { return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Invalid filters." }, { status: 400 }); }
  const total = await Batch.countDocuments(query.filter);
  const totalPages = Math.max(1, Math.ceil(total / query.size)), page = Math.min(query.page, totalPages);
  const batches = await Batch.find(query.filter).sort({ productionDate: -1, createdAt: -1, _id: -1 }).skip((page - 1) * query.size).limit(query.size).populate("createdBy", "name").lean();
  const sums = await Batch.aggregate([{ $match: { ...query.filter, status: query.filter.status || { $ne: "REVERSED" } } }, { $group: { _id: null, kilos: { $sum: "$outputKilos" }, cost: { $sum: "$totalCost" } } }]);
  const totals = query.filter.status === "REVERSED" ? { kilos: 0, cost: 0 } : sums[0] || { kilos: 0, cost: 0 };
  const products = await Product.find({ isActive: true }).select("name unitCode stockPcs buyingPrice").sort({ name: 1 }).lean();
  const bodega = await Bodega.find({ isActive: true }).select("name unitCode stockQty stockHeads stockKilos buyingPrice").sort({ name: 1 }).lean();
  const standards = await StandardPacking.find({ isActive: true }).select("wholeChickenId productId standardPacking").lean();
  const ingredients = [
    ...products.map(p => ({ id: String(p._id), type: "GROCERY", name: p.name, unit: p.unitCode || "PCS", quantity: p.stockPcs, whole: false, kilos: 0 })),
    ...bodega.map(p => ({ id: String(p._id), type: "BODEGA", name: p.name, unit: p.unitCode === "KG" ? "KG" : "PCS", quantity: p.stockQty, whole: p.unitCode !== "KG" && (p.unitCode === "HEAD" || standards.some(s => String(s.wholeChickenId) === String(p._id))), kilos: p.stockKilos })),
  ];
  const expenses = auth?.user.role === "ADMIN" || auth?.user.permissions?.includes("expenses-bodega.manage") ? await Expense.find({ isActive: true, outletId: null, expenseCategory: { $ne: "OUTLET" }, origin: "MANUAL", capitalizedByBatch: null }).select("name amount expenseDate").sort({ expenseDate: -1 }).limit(500).lean() : [];
  const outputs = [...bodega.map(p => ({ id: String(p._id), name: p.name, type: "BODEGA", unit: p.unitCode })), ...products.map(p => ({ id: String(p._id), name: p.name, type: "GROCERY", unit: p.unitCode }))].filter(p => units.some(u => u.code === p.unit)).map(p => ({ ...p, allowsDecimal: units.find(u => u.code === p.unit)!.allowsDecimal }));
  return NextResponse.json({ success: true, batches, pagination: { page, pageSize: query.size, totalPages, total, from: total ? (page - 1) * query.size + 1 : 0, to: Math.min(page * query.size, total) }, totals, ingredients, expenses, outputs }, { headers: { "Cache-Control": "no-store" } });
}

async function post(req: NextRequest) {
  const { response, session: auth } = await requirePermission("slicing.manage"); if (response) return response;
  const body = await req.json().catch(() => null);
  if (!body || !mongoose.isValidObjectId(body.outputProductId) || !/^[a-zA-Z0-9-]{16,80}$/.test(body.requestKey || "") || !Array.isArray(body.ingredients) || !body.ingredients.length || body.ingredients.length > 200) return NextResponse.json({ success: false, message: "Select an output product and ingredients." }, { status: 400 });
  const day = String(body.productionDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > manilaDateString() || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return NextResponse.json({ success: false, message: "Enter a valid production date, not in the future." }, { status: 400 });
  const expenseIds = Array.isArray(body.expenseIds) ? body.expenseIds : [];
  if (expenseIds.length > 50 || expenseIds.some((id: string) => !mongoose.isValidObjectId(id)) || new Set(expenseIds).size !== expenseIds.length) return NextResponse.json({ success: false, message: "Select valid unique production-cost expenses." }, { status: 400 });
  if (expenseIds.length && auth!.user.role !== "ADMIN" && !auth!.user.permissions?.includes("expenses-bodega.manage")) return NextResponse.json({ success: false, message: "Expense management permission is required to allocate expenses." }, { status: 403 });
  const hash = createHash("sha256").update(JSON.stringify({ outputProductId: body.outputProductId, outputType: body.outputType || "BODEGA", outputQuantity: body.outputQuantity, outputKilos: body.outputKilos, productionDate: day, ingredients: body.ingredients, expenseIds, remarks: body.remarks || "" })).digest("hex");
  await dbConnect();
  await ensureProductUnits();
  await Batch.init();
  const session = await mongoose.startSession();
  try {
    let saved;
    await session.withTransaction(async () => {
      const previous = await Batch.findOne({ requestKey: body.requestKey }).session(session);
      if (previous) { if (previous.payloadHash !== hash) throw new Error("This request was already posted with different details. Refresh before another batch."); saved = previous; return; }
      const outputType = body.outputType || "BODEGA";
      if (!["BODEGA", "GROCERY"].includes(outputType)) throw new Error("Select a valid output source.");
      const output = outputType === "BODEGA" ? await Bodega.findOne({ _id: body.outputProductId, isActive: true }).session(session) : await Product.findOne({ _id: body.outputProductId, isActive: true }).session(session);
      if (!output) throw new Error("Select an active Bodega or Grocery finished product.");
      const unit = output.unitCode!;
      const unitPolicy = await ProductUnit.findOne({ code: unit, isActive: true }).session(session).lean();
      if (!unitPolicy) throw new Error("Assign an active Product Unit to this finished product.");
      const { outputQuantity, outputKilos, headValuation } = mainProductionOutput(outputType, unit, Number(body.outputQuantity ?? body.outputKilos), Number(body.outputKilos), unitPolicy.allowsDecimal);
      let outputCostMultiplier = 1;
      if (outputType === "BODEGA" && ["PCS", "PACK"].includes(unit)) {
        if (await StandardPacking.exists({ wholeChickenId: output._id, isActive: true }).session(session)) throw new Error("This product is configured as whole chicken. Use HEAD unit for whole-chicken output.");
        const packs = await StandardPacking.find({ productId: output._id, isActive: true, standardPacking: { $gt: 0 } }).session(session);
        const sizes = [...new Set(packs.map(p => p.standardPacking))];
        if (sizes.length > 1) throw new Error("Resolve multiple output pack sizes before production.");
        outputCostMultiplier = sizes[0] || 1;
        if (unit === "PACK" && !sizes.length) throw new Error("Configure PCS per pack in Standard PCS & Packs before producing this Bodega PACK product.");
      }
      const stockQuantity = mainProductionStockQuantity(outputType, unit, outputQuantity, outputCostMultiplier);
      const snapshots = [];
      const seen = new Set<string>();
      const batchId = new mongoose.Types.ObjectId();
      const date = startOfDayManila(new Date(`${day}T00:00:00+08:00`));
      const remarks = String(body.remarks || "").trim().slice(0, 1000);
      const allocatedExpenses = [];
      for (const expenseId of expenseIds) {
        const expense = await Expense.findOneAndUpdate({ _id: expenseId, isActive: true, outletId: null, expenseCategory: { $ne: "OUTLET" }, origin: "MANUAL", capitalizedByBatch: null }, { $set: { capitalizedByBatch: batchId } }, { new: true, session });
        if (!expense || !Number.isFinite(expense.amount) || expense.amount <= 0) throw new Error("An expense is unavailable, already allocated, or has an invalid amount.");
        if (manilaDateString(expense.expenseDate) !== day) throw new Error("Allocate costs on the same business date as production. Prior-period costs require finance review.");
        allocatedExpenses.push({ expenseId: expense._id, name: expense.name, amount: expense.amount });
      }
      for (const row of body.ingredients) {
        if (!["BODEGA", "GROCERY"].includes(row.type) || !mongoose.isValidObjectId(row.id)) throw new Error("Invalid ingredient.");
        const key = `${row.type}:${row.id}`;
        if (seen.has(key)) throw new Error("Each ingredient may appear only once per batch."); seen.add(key);
        if (row.type === outputType && String(output._id) === row.id) throw new Error("Output product cannot be its own ingredient.");
        const current = await loadInventoryItem(row.type, row.id, session);
        if (["SELLING_EXPENSE", "OPERATING_EXPENSE"].includes(current.item.usage)) throw new Error(`${current.name}: operating/selling supplies are not production ingredients. Use Business Expenses for their consumption.`);
        const quantity = Number(row.quantity), kilos = current.whole ? Number(row.kilos) : 0;
        if (!Number.isFinite(quantity) || quantity <= 0 || !await productQuantityAllowed(current.unit, quantity) || quantity > current.qty) throw new Error(`${current.name}: invalid quantity or insufficient stock.`);
        if (current.whole && (!Number.isFinite(kilos) || kilos <= 0 || kilos > current.kilos || Number(current.item.stockHeads) < quantity)) throw new Error(`${current.name}: enter available heads and actual kilos.`);
        if (current.whole && ((current.qty - quantity === 0) !== (Math.abs(current.kilos - kilos) < 0.000001))) throw new Error(`${current.name}: consuming all heads must also consume their remaining kilos, and vice versa.`);
        let unitCost = Number(current.item.buyingPrice);
        let costMultiplier = 1;
        if (row.type === "BODEGA" && !current.whole && current.unit !== "KG") {
          const standards = await StandardPacking.find({ productId: current.item._id, isActive: true, standardPacking: { $gt: 0 } }).session(session);
          const sizes = [...new Set(standards.map(s => s.standardPacking))];
          if (sizes.length > 1) throw new Error(`${current.name}: resolve multiple pack sizes before production costing.`);
          if (sizes.length === 1) { costMultiplier = sizes[0]; unitCost /= costMultiplier; }
          else if (current.item.unitCode === "PACK") throw new Error(`${current.name}: configure its packing standard first.`);
        }
        if (!Number.isFinite(unitCost) || unitCost <= 0) throw new Error(`${current.name}: set a positive buying cost before production.`);
        const cost = (current.whole ? kilos : quantity) * unitCost;
        snapshots.push({ inventoryType: row.type, inventoryId: current.item._id, productName: current.name, unit: current.unit, quantity, kilos, unitCost, costMultiplier, cost, previousQty: current.qty, newQty: current.qty - quantity, ...(current.whole ? { previousKilos: current.kilos, newKilos: current.kilos - kilos } : {}) });
        if (row.type === "BODEGA") {
          current.item.stockQty -= quantity;
          if (current.whole) { current.item.stockHeads -= quantity; current.item.stockKilos -= kilos; }
          else if (current.unit === "KG") current.item.stockKilos = current.item.stockQty;
          await current.item.save({ session });
          await BodegaLedger.create([{ bodegaProductId: current.item._id, transactionDate: date, type: "STOCK_OUT", quantity, heads: current.whole ? quantity : 0, kilos, kilosDelta: current.whole ? -kilos : undefined, pieces: current.whole ? 0 : quantity, previousStock: current.qty, newStock: current.qty - quantity, referenceType: "MAIN_PRODUCTION", referenceId: batchId, createdBy: auth!.user.id, remarks }], { session });
        } else {
          current.item.stockPcs -= quantity; await current.item.save({ session });
          await GroceryLedger.create([{ productId: current.item._id, transactionDate: date, type: "STOCK_OUT", unit: "PCS", unitCode: current.unit, quantity, previousStock: current.qty, newStock: current.qty - quantity, referenceType: "MAIN_PRODUCTION", referenceId: batchId, createdBy: auth!.user.id, remarks }], { session });
        }
      }
      const before = Number(output.get(outputType === "BODEGA" ? "stockQty" : "stockPcs") || 0), beforeCost = Number(output.buyingPrice || 0);
      const beforeKilos = Number(output.get("stockKilos") || 0);
      const costing = mainProductionCost([...snapshots.map(s => ({ quantity: s.quantity, kilos: s.kilos, whole: s.unit === "HEAD", unitCost: s.unitCost })), ...allocatedExpenses.map(e => ({ quantity: 1, whole: false, unitCost: e.amount }))], headValuation ? outputKilos : stockQuantity, headValuation ? beforeKilos : before, beforeCost / outputCostMultiplier);
      // Bodega sliced products retain their configured buying cost per pack.
      costing.weightedCost *= outputCostMultiplier;
      output.set(outputType === "BODEGA" ? "stockQty" : "stockPcs", before + stockQuantity);
      if (outputType === "BODEGA" && (unit === "KG" || unit === "HEAD")) output.set("stockKilos", beforeKilos + outputKilos);
      if (headValuation) output.set("stockHeads", before + outputQuantity);
      output.buyingPrice = costing.weightedCost;
      await output.save({ session });
      const entry = { transactionDate: date, type: "STOCK_IN" as const, quantity: stockQuantity, previousStock: before, newStock: before + stockQuantity, referenceType: "MAIN_PRODUCTION", referenceId: batchId, createdBy: auth!.user.id, remarks };
      if (outputType === "BODEGA") await BodegaLedger.create([{ ...entry, bodegaProductId: output._id, kilos: outputKilos, kilosDelta: outputKilos || undefined, heads: unit === "HEAD" ? outputQuantity : 0, pieces: ["PCS", "PACK"].includes(unit) ? stockQuantity : 0 }], { session });
      else await GroceryLedger.create([{ ...entry, productId: output._id, unit: "PCS", unitCode: unit }], { session });
      [saved] = await Batch.create([{ _id: batchId, requestKey: body.requestKey, payloadHash: hash, batchNumber: `PROD-${randomUUID().slice(0, 8).toUpperCase()}`, productionDate: date, outputType, outputProductId: output._id, outputName: output.name, outputStockQuantity: stockQuantity, outputQuantity, outputUnit: unit, outputUnitCost: costing.totalCost / outputQuantity, outputKilos, outputBeforeKilos: beforeKilos, outputAfterKilos: beforeKilos + outputKilos, outputBefore: before, outputAfter: before + stockQuantity, outputPreviousCost: beforeCost, totalCost: costing.totalCost, costPerKilo: costing.costPerKilo, weightedCost: costing.weightedCost, ingredients: snapshots, allocatedExpenses, remarks, createdBy: auth!.user.id }], { session });
    });
    return NextResponse.json({ success: true, message: "Production posted. Inputs deducted and finished stock added.", data: saved });
  } catch (error) { return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Unable to post batch." }, { status: 409 }); }
  finally { await session.endSession(); }
}
export const POST = withAuditLog(post, { module: "PRODUCTION", action: "POST_BATCH", entityType: "MAIN_PRODUCTION" });
