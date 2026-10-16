import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";
import { fetchAll, nextMonthStart } from "../fetch-all";

export default defineTool({
  name: "sales_by_month",
  title: "Sales by month",
  description:
    "INVOICED net sales, gross profit and invoice count grouped by invoice issue_date month and segment for a year (IDR). This is NOT the dashboard revenue definition — dashboard revenue is deals in po_secured + invoice_issued by expected_close_date; use sales_vs_target with basis 'deals' for that. Limited to data the signed-in user can see.",
  inputSchema: {
    year: z.number().int().min(2000).max(2100).describe("Calendar year, e.g. 2026."),
    segment: z.enum(["B2G", "B2B", "B2C"]).optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ year, segment }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    const supabase = supabaseForUser(ctx);
    const { data, error } = await fetchAll<{
      segment: string | null; net_sales: number; gross_profit: number; issue_date: string;
    }>((from, to) => {
      let q = supabase
        .from("invoices")
        .select("segment,net_sales,gross_profit,issue_date")
        .gte("issue_date", `${year}-01-01`)
        .lt("issue_date", nextMonthStart(year, 12))
        .order("issue_date")
        .range(from, to);
      if (segment) q = q.eq("segment", segment);
      return q;
    });
    if (error) return { content: [{ type: "text", text: error }], isError: true };
    const groups: Record<string, { month: string; segment: string; net_sales: number; gross_profit: number; invoices: number }> = {};
    for (const r of data) {
      const m = String(r.issue_date).slice(0, 7);
      const s = String(r.segment ?? "Unknown");
      const k = `${m}|${s}`;
      groups[k] ??= { month: m, segment: s, net_sales: 0, gross_profit: 0, invoices: 0 };
      groups[k].net_sales += Number(r.net_sales ?? 0);
      groups[k].gross_profit += Number(r.gross_profit ?? 0);
      groups[k].invoices += 1;
    }
    const rows = Object.values(groups).sort((a, b) => a.month.localeCompare(b.month) || a.segment.localeCompare(b.segment));
    return { content: [{ type: "text", text: JSON.stringify({ year, currency: "IDR", rows }) }] };
  },
});
