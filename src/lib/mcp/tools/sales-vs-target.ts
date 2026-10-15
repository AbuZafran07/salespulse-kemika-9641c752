import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";
import { fetchAll, monthKey, nextMonthStart } from "../fetch-all";

const round2 = (n: number) => Math.round(n * 100) / 100;
const pct = (actual: number, target: number) => (target > 0 ? round2((actual / target) * 100) : null);

export default defineTool({
  name: "sales_vs_target",
  title: "Sales vs target",
  description:
    "Compare actual revenue and gross profit with targets for a period, grouped by segment or sales person. basis 'deals' (default) uses won deals (PO Secured / Invoice Issued) by expected close date, like the dashboard; 'invoices' uses issued invoices. Returns revenue achievement % and margin % vs target margin % (IDR). Limited to data the signed-in user can see.",
  inputSchema: {
    year: z.number().int().min(2000).max(2100).describe("Calendar year, e.g. 2026."),
    month_from: z.number().int().min(1).max(12).default(1).describe("First month (1-12)."),
    month_to: z.number().int().min(1).max(12).default(12).describe("Last month (1-12)."),
    group_by: z.enum(["segment", "sales"]).describe("Group results by segment or by sales person."),
    basis: z
      .enum(["deals", "invoices"])
      .default("deals")
      .describe("'deals' = won deals by expected_close_date (dashboard definition); 'invoices' = invoices by issue_date."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ year, month_from, month_to, group_by, basis }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    if (month_from > month_to) return { content: [{ type: "text", text: "month_from must be <= month_to" }], isError: true };
    const supabase = supabaseForUser(ctx);
    const fromKey = monthKey(year, month_from);
    const toKey = monthKey(year, month_to);
    const startDate = `${fromKey}-01`;
    const endExclusive = nextMonthStart(year, month_to);

    type Actual = { segment: string | null; sales_id: string; revenue: number; gross_profit: number };
    const actualsPromise: Promise<{ data: Actual[]; error: string | null }> =
      basis === "deals"
        ? fetchAll<{ segment: string | null; sales_id: string; value: number; expected_margin: number | null }>((from, to) =>
            supabase
              .from("deals")
              .select("segment,sales_id,value,expected_margin")
              .in("stage", ["po_secured", "invoice_issued"])
              .gte("expected_close_date", startDate)
              .lt("expected_close_date", endExclusive)
              .order("expected_close_date")
              .range(from, to),
          ).then(({ data, error }) => ({
            error,
            data: data.map((d) => {
              const value = Number(d.value ?? 0);
              return { segment: d.segment, sales_id: d.sales_id, revenue: value, gross_profit: (value * Number(d.expected_margin ?? 0)) / 100 };
            }),
          }))
        : fetchAll<{ segment: string | null; sales_id: string; net_sales: number; gross_profit: number }>((from, to) =>
            supabase
              .from("invoices")
              .select("segment,sales_id,net_sales,gross_profit")
              .gte("issue_date", startDate)
              .lt("issue_date", endExclusive)
              .order("issue_date")
              .range(from, to),
          ).then(({ data, error }) => ({
            error,
            data: data.map((r) => ({
              segment: r.segment,
              sales_id: r.sales_id,
              revenue: Number(r.net_sales ?? 0),
              gross_profit: Number(r.gross_profit ?? 0),
            })),
          }));

    const [act, tgt] = await Promise.all([
      actualsPromise,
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
    if (act.error) return { content: [{ type: "text", text: act.error }], isError: true };
    if (tgt.error) return { content: [{ type: "text", text: tgt.error }], isError: true };

    type Row = {
      key: string; name?: string | null; revenue: number; gross_profit: number;
      revenue_target: number; margin_weighted: number; margin_weight: number;
    };
    const groups: Record<string, Row> = {};
    const get = (key: string): Row =>
      (groups[key] ??= { key, revenue: 0, gross_profit: 0, revenue_target: 0, margin_weighted: 0, margin_weight: 0 });
    for (const r of act.data) {
      const g = get(group_by === "segment" ? String(r.segment ?? "Unknown") : r.sales_id);
      g.revenue += r.revenue;
      g.gross_profit += r.gross_profit;
    }
    for (const r of tgt.data) {
      const g = get(group_by === "segment" ? r.segment : r.user_id);
      const rt = Number(r.revenue_target ?? 0);
      g.revenue_target += rt;
      g.margin_weighted += Number(r.margin_target ?? 0) * rt;
      g.margin_weight += rt;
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
      .map((g) => {
        const actual_margin_pct = g.revenue > 0 ? round2((g.gross_profit / g.revenue) * 100) : null;
        const target_margin_pct = g.margin_weight > 0 ? round2(g.margin_weighted / g.margin_weight) : null;
        return {
          ...(group_by === "segment" ? { segment: g.key } : { user_id: g.key, full_name: g.name ?? null }),
          revenue: round2(g.revenue),
          revenue_target: g.revenue_target,
          revenue_achievement_pct: pct(g.revenue, g.revenue_target),
          gross_profit: round2(g.gross_profit),
          actual_margin_pct,
          target_margin_pct,
          margin_gap_pts:
            actual_margin_pct !== null && target_margin_pct !== null ? round2(actual_margin_pct - target_margin_pct) : null,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            year, month_from, month_to, group_by, basis,
            period: { start: startDate, end_exclusive: endExclusive },
            currency: "IDR",
            units: { revenue: "IDR", gross_profit: "IDR", margin: "percent", margin_gap_pts: "percentage points" },
            rows,
          }),
        },
      ],
    };
  },
});
