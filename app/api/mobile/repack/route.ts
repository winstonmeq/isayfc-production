// Mobile and browser production share stock checks, usage costing and menu identity.
import { NextRequest, NextResponse } from "next/server";
import { POST as postMixing } from "@/app/api/pos/mixing/route";
import dbConnect from "@/lib/mongodb";
import { requireMobileAuth } from "@/lib/mobile-auth";
import { startOfDayManila, addDays } from "@/lib/date-utils";
import OutletInventoryModel from "@/models/OutletInventory";
import OutletStockTransactionModel from "@/models/OutletStockTransaction";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const { user, response } = await requireMobileAuth(req, [
    "outlet-repack.manage",
    "outlet-inventory.view",
    "outlet-inventory.manage",
  ]);
  if (response) return response;

  if (!user.outlet) {
    return NextResponse.json(
      { success: false, message: "Your account is not assigned to an outlet." },
      { status: 400 }
    );
  }

  await dbConnect();

  const { searchParams } = new URL(req.url);
  const limit = Math.min(Math.max(Number(searchParams.get("limit") || 50), 1), 200);

  // Today's repack ledger rows for this outlet (both sides of each conversion).
  // startOfDayManila gives the true Manila midnight regardless of the server's
  // timezone — rebuilding from calendar parts with `new Date(y, m, d)` would be
  // off by 8 hours on a UTC server.
  const dayStart = startOfDayManila();
  const dayEnd = addDays(dayStart, 1);

  const rows = await OutletStockTransactionModel.find({
    outletId: user.outlet.id,
    type: { $in: ["REPACK_OUT", "REPACK_IN"] },
    transactionDate: { $gte: dayStart, $lt: dayEnd },
  })
    .sort({ transactionDate: -1, _id: -1 })
    .limit(limit * 4) // a single repack writes several rows; over-fetch then group
    .lean();

  // Group both sides by the shared referenceId so the app can show one card per
  // conversion: the consumed source and the produced targets.
  const byRef = new Map<
    string,
    {
      referenceId: string;
      transactionDate?: string;
      source: { productName: string; quantity: number } | null;
      sources: { productName: string; quantity: number }[];
      targets: { productName: string; quantity: number }[];
    }
  >();

  for (const r of rows as any[]) {
    const ref = String(r.referenceId || r._id);
    if (!byRef.has(ref)) {
      byRef.set(ref, {
        referenceId: ref,
        transactionDate: r.transactionDate
          ? new Date(r.transactionDate).toISOString()
          : undefined,
        source: null,
        sources: [],
        targets: [],
      });
    }
    const entry = byRef.get(ref)!;
    const cell = { productName: r.productName || "", quantity: Number(r.quantity || 0) };
    if (r.type === "REPACK_OUT") {
      entry.sources.push(cell);
      entry.source ??= cell;
    }
    else entry.targets.push(cell);
  }

  const data = Array.from(byRef.values()).slice(0, limit);

  return NextResponse.json({ success: true, outlet: user.outlet, data });
}

export async function POST(req: NextRequest) {
  const { user, response } = await requireMobileAuth(req, "outlet-repack.manage");
  if (response) return response;
  if (!user.outlet) return NextResponse.json({ success: false, message: "Select an outlet." }, { status: 403 });
  const body = await req.json().catch(() => null);
  const targets = Array.isArray(body?.targets) ? body.targets : [];
  if (targets.length !== 1) return NextResponse.json({ success: false, message: "Select one finished menu product per batch. Update the mobile app." }, { status: 400 });
  const target = targets[0];
  let menuId = String(target.productId || "");
  if (target.inventoryId) {
    const stock = await OutletInventoryModel.findOne({ _id: target.inventoryId, outletId: user.outlet.id, isActive: true }).lean();
    menuId = String(stock?.productId || "");
  }
  // The shared handler validates that this identity belongs to an active menu
  // at this outlet. Never infer a finished product from its display name.
  const forwarded = new NextRequest(req.url, { method: "POST", headers: req.headers, body: JSON.stringify({
    outletId: user.outlet.id, menuItemId: menuId, outputQty: target.qty,
    sources: body.sources || [{ inventoryId: body.sourceInventoryId, quantity: body.sourceQty }],
    remarks: body.remarks || "", idempotencyKey: body.idempotencyKey,
  }) });
  return postMixing(forwarded);
}
