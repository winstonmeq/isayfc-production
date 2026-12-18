import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROLE_PRESETS, normalizeRolePermissions, canAccessPosOutlet } from "../lib/role-permissions";

test("store Outlet Manager has all operational tools without main or cross-store powers", () => {
  const preset = ROLE_PRESETS.find(role => role.name === "Outlet Manager")!;
  const permissions = normalizeRolePermissions(preset.permissions);
  for (const key of ["pos.view", "pos.manage", "pos.menu.manage", "pos.expenses.manage", "pos.deductions.manage", "stock-transfers.confirm", "outlet-repack.manage", "outlet-inventory.manage", "reports.print"]) assert.ok(permissions.includes(key as typeof permissions[number]), key);
  assert.ok(!permissions.includes("sales.manage"));
  assert.ok(!permissions.includes("pos.all-outlets"));
  const access = { role: "USER", roleName: preset.name, permissions };
  assert.equal(canAccessPosOutlet(access, "assigned", "assigned"), true);
  assert.equal(canAccessPosOutlet(access, "assigned", "another"), false);
});

test("cashier stays assigned to one outlet, even with an accidentally granted all-outlets permission", () => {
  const preset = ROLE_PRESETS.find(role => role.name === "Outlet Cashier")!;
  const permissions = normalizeRolePermissions([...preset.permissions, "pos.all-outlets"]);
  const access = { role: "USER", roleName: preset.name, permissions };
  assert.equal(canAccessPosOutlet(access, "store-a", "store-a"), true);
  assert.equal(canAccessPosOutlet(access, "store-a", "store-b"), false);
  assert.equal(canAccessPosOutlet(access, "", "store-a"), false);
  assert.equal(canAccessPosOutlet(access, "store-a", ""), false);
  for (const key of ["pos.manage", "pos.view"]) assert.ok(permissions.includes(key as typeof permissions[number]));
  for (const key of ["pos.menu.manage", "outlet-inventory.manage", "sales.manage", "users.manage"])
    assert.ok(!permissions.includes(key as typeof permissions[number]), key);
});

test("outlet manager cannot escape assignment through role naming alone", () => {
  const preset = ROLE_PRESETS.find(role => role.name === "Outlet Manager")!;
  const access = { role: "MANAGER", roleName: preset.name, permissions: normalizeRolePermissions(preset.permissions) };
  assert.equal(canAccessPosOutlet(access, "store-a", "store-b"), false);
  assert.equal(canAccessPosOutlet(access, "", "store-a"), false);
});

test("mobile operations share browser rules and overwrite client outlet scope", () => {
  const route = readFileSync("app/api/mobile/operations/[tool]/route.ts", "utf8");
  assert.ok(route.includes('"@/app/api/pos/mixing/route"'));
  assert.ok(route.includes('"@/app/api/pos/stock-control/route"'));
  assert.ok(route.includes('"@/app/api/pos/reports/route"'));
  assert.ok(route.includes('...body, outletId: user.outlet.id'));
  const mixing = readFileSync("app/api/pos/mixing/route.ts", "utf8");
  assert.ok(mixing.includes('source.stockQty || 0) < ingredient.quantity'));
  assert.ok(mixing.includes('productId: menu._id'));
  assert.ok(mixing.includes('prior.requestHash !== requestHash'));
  assert.ok(mixing.includes('idempotencyKey: key, requestHash'));
});

test("mobile sales and expenses no longer require shifts; main-sales permission cannot post outlet sales", () => {
  const sales = readFileSync("app/api/mobile/sales/route.ts", "utf8");
  assert.ok(sales.includes('requireMobileAuth(req, "pos.manage")'));
  assert.ok(!sales.includes('Open a cash shift before recording sales.'));
  const expense = readFileSync("app/api/mobile/expenses/route.ts", "utf8");
  assert.ok(!expense.includes('throw new Error("NO_OPEN_SHIFT")'));
  const receive = readFileSync("app/api/mobile/transfers/[id]/route.ts", "utf8");
  assert.ok(receive.includes('receivedQty: Number(i.receivedQty)'));
});
