import { NextRequest, NextResponse } from "next/server";
import { requireMobileAuth } from "@/lib/mobile-auth";
import { canSelectPosOutlets } from "@/lib/role-permissions";
import Outlet from "@/models/Outlet";

export async function GET(req: NextRequest) {
  const { user, response } = await requireMobileAuth(req, ["pos.view", "pos.manage"]);
  if (response) return response;
  const rows = await Outlet.find({ isActive: true, status: "ACTIVE", ...(canSelectPosOutlets(user) ? {} : { _id: user.outlet?.id || null }) }).select("name code").sort({ name: 1 }).lean();
  return NextResponse.json({ success: true, data: rows.map(row => ({ id: String(row._id), name: row.name, code: row.code })) });
}
