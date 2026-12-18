import test from "node:test";
import assert from "node:assert/strict";
import { mainProductionOutput, mainProductionStockQuantity } from "../lib/main-production-output";
import { DEFAULT_PRODUCT_UNITS } from "../lib/product-unit-policy";
import { mainProductionCost } from "../lib/main-production-cost";

test("both inventories accept PCS, KG and HEAD with the correct valuation basis", () => {
  for (const type of ["BODEGA", "GROCERY"]) {
    for (const unit of ["PCS", "KG", "HEAD"]) {
      const output = mainProductionOutput(type, unit, 10, 15);
      assert.equal(output.outputQuantity, 10);
      assert.equal(output.outputKilos, unit === "KG" ? 10 : type === "BODEGA" && unit === "HEAD" ? 15 : 0);
      const valuationQty = output.headValuation ? output.outputKilos : output.outputQuantity;
      const cost = mainProductionCost([{ quantity: 1, whole: false, unitCost: 1500 }], valuationQty);
      assert.equal(cost.weightedCost, output.headValuation ? 100 : 150);
      assert.equal(cost.totalCost / output.outputQuantity, 150);
    }
  }
});

test("KG allows decimal output; counted outputs and measured head weight are validated", () => {
  assert.equal(mainProductionOutput("GROCERY", "KG", 2.5, 0).outputKilos, 2.5);
  for (const unit of ["PCS", "HEAD"]) assert.throws(() => mainProductionOutput("GROCERY", unit, 1.5, 2));
  for (const qty of [0, -1, NaN, Infinity]) assert.throws(() => mainProductionOutput("BODEGA", "PCS", qty, 0));
  assert.throws(() => mainProductionOutput("BODEGA", "HEAD", 1, 0));
  assert.throws(() => mainProductionOutput("BODEGA", "UNREGISTERED", 1, 0));
  assert.throws(() => mainProductionOutput("OUTLET", "PCS", 1, 0));
});

test("all standard output units and configured custom units follow decimal policy", () => {
  for (const { code, allowsDecimal } of DEFAULT_PRODUCT_UNITS) {
    for (const type of ["BODEGA", "GROCERY"]) {
      assert.equal(mainProductionOutput(type, code, 2, 3, allowsDecimal).outputQuantity, 2);
      if (!allowsDecimal) assert.throws(() => mainProductionOutput(type, code, 1.5, 3, allowsDecimal));
    }
  }
  assert.equal(mainProductionOutput("GROCERY", "LITER", 1.5, 0, true).outputQuantity, 1.5);
  assert.throws(() => mainProductionOutput("GROCERY", "BOX", 1.5, 0, false));
});

test("Grocery packs remain packs; Bodega packs become configured base pieces with per-pack costs", () => {
  assert.equal(mainProductionStockQuantity("GROCERY", "PACK", 3), 3);
  const base = mainProductionStockQuantity("BODEGA", "PACK", 3, 50);
  assert.equal(base, 150);
  const cost = mainProductionCost([{ quantity: 1, whole: false, unitCost: 1200 }], base, 50, 300 / 50);
  assert.equal(cost.weightedCost * 50, 375);
  assert.throws(() => mainProductionStockQuantity("BODEGA", "PACK", 3, 0));
});
