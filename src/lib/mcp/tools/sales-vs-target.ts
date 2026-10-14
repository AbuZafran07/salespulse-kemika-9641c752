import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";
import { fetchAll, monthKey } from "../fetch-all";

const pct = (actual: number, target: number) => (target > 0 ? Math.round((actual / target) * 10000) / 100 : null);

export default defineTool({
  name: "sales_vs_target",
  title: "Sales vs target",
  description: "Compare actual invoiced net sales and gross profit with revenue and margin targets for a period, grouped by segment or sales person, with achievement % (IDR). Limited to data the signed-in user can see.",
  inputSchema: {
    year: z.number().int().min(2000).max(2100).describe("Calendar year, e.g. 2026."),
    month_from: z.number().int().min(1).max(12).default(1).describe("First month (1-12)."),
    month_to: z.number().int().min(1).max(12).default(12).describe("Last month (1-12)."),
    group_by: z.enum(["segment", "sales"]).describe("Group results by segment or by sales person."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ year, month_from, month_to, group_by }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    if (month_from > month_to) return { content: [{ type: "text", text: "month_from must be <= month_to" }], isError: true };
    const supabase = supabaseForUser(ctx);
    const fromKey = monthKey(year, month_from);
    const toKey = monthKey(year, month_to);
    const startDate = `${fromKey}-01`;
    const endDate = `${year}-${String(month_to).padStart(2, "0")}-31`;

    const [inv, tgt] = await Promise.all([
      fetchAll<{ segment: string | null; sales_id: string; net_sales: number; gross_profit: number }>((from, to) =>
        supabase
          .from("invoices")
          .select("segment,sales_id,net_sales,gross_profit")
          .gte("issue_date", startDate)
          .lte("issue_date", endDate)
          .order("issue_date")
          .range(from, to),
      ),
      fetchAll<{ segment: string; user_id: string; revenue_target: number; margin_target: number }>((from, to) =>
        supabase
          .from("targets")
          .select("segment,user_id,revenue_target,margin_target")
          .gte("month", fromKey)
          .lte("month", toKey)
          .order("month")
          .range(from, to),
      ),
    ]);
    if (inv.error) return { content: [{ type: "text", text: inv.error }], isError: true };
    if (tgt.error) return { content: [{ type: "text", text: tgt.error }], isError: true };

    type Row = { key: string; name?: string | null; net_sales: number; gross_profit: number; revenue_target: number; margin_target: number };
    const groups: Record<string, Row> = {};
    const get = (key: string): Row => (groups[key] ??= { key, net_sales: 0, gross_profit: 0, revenue_target: 0, margin_target: 0 });
    for (const r of inv.data) {
      const g = get(group_by === "segment" ? String(r.segment ?? "Unknown") : r.sales_id);
      g.net_sales += Number(r.net_sales ?? 0);
      g.gross_profit += Number(r.gross_profit ?? 0);
    }
    for (const r of tgt.data) {
      const g = get(group_by === "segment" ? r.segment : r.user_id);
      g.revenue_target += Number(r.revenue_target ?? 0);
      g.margin_target += Number(r.margin_target ?? 0);
    }

    if (group_by === "sales") {
      const ids = Object.keys(groups);
      if (ids.length) {
        const { data: profs, error } = await supabase.from("profiles").select("user_id,full_name").in("user_id", ids);
        if (error) return { content: [{ type: "text", text: error.message }], isError: true };
        for (const p of profs ?? []) if (groups[p.user_id]) groups[p.user_id].name = p.full_name;
      }
    }

    const rows = Object.values(groups)
      .map((g) => ({
        ...(group_by === "segment" ? { segment: g.key } : { user_id: g.key, full_name: g.name ?? null }),
        net_sales: g.net_sales,
        revenue_target: g.revenue_target,
        revenue_achievement_pct: pct(g.net_sales, g.revenue_target),
        gross_profit: g.gross_profit,
        margin_target: g.margin_target,
        margin_achievement_pct: pct(g.gross_profit, g.margin_target),
      }))
      .sort((a, b) => b.net_sales - a.net_sales);
    return {
      content: [{ type: "text", text: JSON.stringify({ year, month_from, month_to, group_by, currency: "IDR", rows }) }],
    };
  },
});
