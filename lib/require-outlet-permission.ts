import type { NextRequest } from "next/server";
import type { Session } from "next-auth";
import { requirePermission } from "@/lib/require-permission";
import { requireMobileAuth } from "@/lib/mobile-auth";
import type { RolePermission } from "@/lib/role-permissions";

// Only outlet handlers opt into bearer authentication. Their existing outlet
// authorization and transaction rules remain shared with the browser.
export async function requireOutletPermission(req: NextRequest, permission: RolePermission | RolePermission[]) {
  if (!req.headers.get("authorization")) return requirePermission(permission);
  const { user, response } = await requireMobileAuth(req, permission);
  if (response) return { session: null, response };
  return { response: null, session: {
    expires: new Date(Date.now() + 60000).toISOString(),
    user: { id: user.id, name: user.name, email: user.email, role: user.role, roleName: user.roleName, permissions: user.permissions },
  } as Session };
}
