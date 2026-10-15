import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";
import { fetchAll, monthKey } from "../fetch-all";

export default defineTool({
  name: "list_sales_targets",
  title: "List sales targets",
  description: "List monthly targets per sales person and segment for a year: revenue_target in IDR and margin_target as a percentage (e.g. 17 = 17%), limited to data the signed-in user can see.",
  inputSchema: {
    year: z.number().int().min(2000).max(2100).describe("Calendar year, e.g. 2026."),
    month: z.number().int().min(1).max(12).optional().describe("Month number 1-12."),
    segment: z.enum(["B2G", "B2B", "B2C"]).optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ year, month, segment }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    const supabase = supabaseForUser(ctx);
    const { data, error } = await fetchAll<{
      month: string; segment: string; user_id: string; revenue_target: number; margin_target: number;
    }>((from, to) => {
      let q = supabase
        .from("targets")
        .select("month,segment,user_id,revenue_target,margin_target")
        .order("month")
        .order("segment")
        .range(from, to);
      q = month ? q.eq("month", monthKey(year, month)) : q.like("month", `${year}-%`);
      if (segment) q = q.eq("segment", segment);
      return q;
    });
    if (error) return { content: [{ type: "text", text: error }], isError: true };

    const ids = [...new Set(data.map((r) => r.user_id))];
    const names: Record<string, string> = {};
    if (ids.length) {
      const { data: profs, error: pErr } = await supabase.from("profiles").select("user_id,full_name").in("user_id", ids);
      if (pErr) return { content: [{ type: "text", text: pErr.message }], isError: true };
      for (const p of profs ?? []) names[p.user_id] = p.full_name;
    }
    const rows = data.map((r) => ({
      month: r.month,
      segment: r.segment,
      user_id: r.user_id,
      full_name: names[r.user_id] ?? null,
      revenue_target: Number(r.revenue_target ?? 0),
      margin_target: Number(r.margin_target ?? 0),
    }));
    return { content: [{ type: "text", text: JSON.stringify({ year, currency: "IDR", units: { revenue_target: "IDR", margin_target: "percent" }, count: rows.length, targets: rows }) }] };
  },
});
