import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";

export default defineTool({
  name: "sales_summary",
  title: "Sales summary",
  description:
    "Summarize INVOICED net sales and gross profit per segment for a year, by invoice issue_date. This is NOT the dashboard revenue definition — dashboard revenue is deals in po_secured + invoice_issued by expected_close_date; use sales_vs_target with basis 'deals' for that. Limited to data the signed-in user can see.",
  inputSchema: { year: z.number().int().min(2000).max(2100).describe("Calendar year, e.g. 2026.") },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ year }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    const { data, error } = await supabaseForUser(ctx)
      .from("invoices")
      .select("segment,net_sales,gross_profit")
      .gte("issue_date", `${year}-01-01`)
      .lte("issue_date", `${year}-12-31`);
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };
    const bySeg: Record<string, { net_sales: number; gross_profit: number; invoices: number }> = {};
    for (const r of data ?? []) {
      const k = String(r.segment ?? "Unknown");
      bySeg[k] ??= { net_sales: 0, gross_profit: 0, invoices: 0 };
      bySeg[k].net_sales += Number(r.net_sales ?? 0);
      bySeg[k].gross_profit += Number(r.gross_profit ?? 0);
      bySeg[k].invoices += 1;
    }
    return { content: [{ type: "text", text: JSON.stringify({ year, currency: "IDR", segments: bySeg }) }] };
  },
});
