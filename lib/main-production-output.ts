import { DEFAULT_PRODUCT_UNITS, validUnitQuantity } from "./product-unit-policy";
/** Active unit policy is supplied by the server; standard units remain usable by pure callers. */
export function mainProductionOutput(type: string, unit: string, quantity: number, kilos: number, allowsDecimal?: boolean) {
  const standard = DEFAULT_PRODUCT_UNITS.find(item => item.code === unit);
  if (!["BODEGA", "GROCERY"].includes(type) || (!standard && allowsDecimal === undefined)) throw new Error("Select a Bodega or Grocery output with an active product unit.");
  if (quantity <= 0 || !validUnitQuantity(quantity, allowsDecimal ?? standard!.allowsDecimal)) throw new Error("Enter a positive finished quantity following the selected unit's decimal policy.");
  const headValuation = type === "BODEGA" && unit === "HEAD";
  const outputKilos = unit === "KG" ? quantity : headValuation ? kilos : 0;
  if (headValuation && (!Number.isFinite(outputKilos) || outputKilos <= 0 || outputKilos > Number.MAX_SAFE_INTEGER)) throw new Error("Enter actual finished kilos for HEAD output.");
  return { outputQuantity: quantity, outputKilos, headValuation };
}

export function mainProductionStockQuantity(type: string, unit: string, quantity: number, packSize = 1) {
  if (!Number.isSafeInteger(packSize) || packSize <= 0) throw new Error("Configure a positive whole PCS-per-pack quantity.");
  const stock = type === "BODEGA" && unit === "PACK" ? quantity * packSize : quantity;
  if (!Number.isFinite(stock) || stock <= 0 || stock > Number.MAX_SAFE_INTEGER) throw new Error("Invalid finished stock quantity.");
  return stock;
}
