import { NextRequest, NextResponse } from "next/server";
import { requireMobileAuth } from "@/lib/mobile-auth";
import { GET as reports } from "@/app/api/pos/reports/route";
import { GET as controls, POST as postControl } from "@/app/api/pos/stock-control/route";
import { POST as mixing } from "@/app/api/pos/mixing/route";
import { POST as receive } from "@/app/api/pos/transfers/[id]/confirm/route";
import { GET as deliveries } from "@/app/api/pos/transfers/route";
import { GET as expenses, POST as expense } from "@/app/api/pos/expenses/route";
import { POST as usage } from "@/app/api/pos/stock-usage/route";
import { GET as history } from "@/app/api/pos/mixing/history/route";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ tool: string }> };
async function dispatch(req: NextRequest, context: Context) {
  try {
    const { user, response } = await requireMobileAuth(req);
    if (response) return response;
    if (!user.outlet) return NextResponse.json({ success: false, message: "Select an authorized outlet." }, { status: 403 });
    const { tool } = await context.params;
    const url = new URL(req.url);
    url.searchParams.set("outletId", user.outlet.id);
    const body = req.method === "POST" ? await req.json() : null;
    const scoped = new NextRequest(url, { method: req.method, headers: req.headers,
      ...(body ? { body: JSON.stringify({ ...body, outletId: user.outlet.id }) } : {}) });
    if (req.method === "GET" && tool === "reports") return reports(scoped);
    if (req.method === "GET" && tool === "deliveries") return deliveries(scoped);
    if (req.method === "GET" && tool === "mixing-history") return history(scoped);
    if (tool === "expenses") return req.method === "GET" ? expenses(scoped) : expense(scoped);
    if (req.method === "POST" && tool === "stock-usage") return usage(scoped);
    if (tool === "stock-control") return req.method === "GET" ? controls(scoped) : postControl(scoped);
    if (req.method === "POST" && tool === "mixing") return mixing(scoped);
    if (req.method === "POST" && tool === "receive") return receive(scoped, { params: Promise.resolve({ id: String(body?.transferId || "") }) });
    return NextResponse.json({ success: false, message: "Unknown outlet tool." }, { status: 404 });
  } catch {
    return NextResponse.json({ success: false, message: "Unable to complete the outlet request. Refresh and retry." }, { status: 503 });
  }
}
export const GET = dispatch;
export const POST = dispatch;
