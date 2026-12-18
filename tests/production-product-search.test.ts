import test from "node:test";
import assert from "node:assert/strict";
import { productionProductMatches as matches } from "../lib/production-product-search";

test("production dropdown search uses substrings rather than scattered fuzzy letters", () => {
  assert.equal(matches({ name: "MARINATED LETSON 65K", type: "BODEGA", unit: "KG" }, " ma "), true);
  assert.equal(matches({ name: "MINERAL WATER 1L", type: "GROCERY", unit: "PCS" }, "MA"), false);
  assert.equal(matches({ name: "MARINATED LETSON", type: "GROCERY", unit: "PCS" }, "letson grocery pcs"), true);
  assert.equal(matches({ name: "OS1", type: "BODEGA", unit: "HEAD" }, ""), true);
  assert.equal(matches({ name: "OS1", type: "BODEGA", unit: "HEAD" }, "os1 grocery"), false);
});
