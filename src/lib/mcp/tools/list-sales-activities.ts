import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";
import { fetchAll } from "../fetch-all";

// "Today" in Asia/Jakarta (UTC+7) as YYYY-MM-DD.
const jakartaToday = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
};

const dayAfter = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

export default defineTool({
  name: "list_sales_activities",
  title: "List sales activities",
  description:
    "Sales activities (visits, calls, etc.) with activity_date in a date range, limited to what the signed-in user can see. Includes a per-sales-person summary: activity count by type, total cost, and overdue next actions (next_action_date before today, Asia/Jakarta). Evidence is returned as a boolean, never the URL.",
  inputSchema: {
    date_from: z.string().describe("YYYY-MM-DD; activity_date on or after this date."),
    date_to: z.string().optional().describe("YYYY-MM-DD; inclusive end. Defaults to date_from."),
    sales_user_id: z.string().uuid().optional().describe("Filter by sales person."),
    type: z.string().optional().describe("Activity type, e.g. visit, call."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ date_from, date_to, sales_user_id, type }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    const supabase = supabaseForUser(ctx);
    const endExclusive = dayAfter(date_to ?? date_from);
    const { data, error } = await fetchAll((from, to) => {
      let q = supabase
        .from("sales_activities")
        .select("id,activity_date,type,purpose,outcome,notes,next_action_date,cost,evidence_url,sales_id,accounts(name)")
        .gte("activity_date", date_from)
        .lt("activity_date", endExclusive)
        .order("activity_date")
        .range(from, to);
      if (sales_user_id) q = q.eq("sales_id", sales_user_id);
      if (type) q = q.eq("type", type);
      return q;
    });
    if (error) return { content: [{ type: "text", text: error }], isError: true };

    const ids = [...new Set(data.map((r) => r.sales_id).filter(Boolean))] as string[];
    const names: Record<string, string> = {};
    if (ids.length) {
      const { data: profs } = await supabase.from("profiles").select("user_id,full_name").in("user_id", ids);
      for (const p of profs ?? []) names[p.user_id] = p.full_name;
    }

    const today = jakartaToday();
    const summary: Record<string, { sales_name: string | null; by_type: Record<string, number>; total_cost: number; overdue_next_actions: number }> = {};
    const rows = data.map((r) => {
      const salesName = names[r.sales_id] ?? null;
      const s = (summary[r.sales_id] ??= { sales_name: salesName, by_type: {}, total_cost: 0, overdue_next_actions: 0 });
      const t = String(r.type ?? "unknown");
      s.by_type[t] = (s.by_type[t] ?? 0) + 1;
      s.total_cost += Number(r.cost ?? 0);
      if (r.next_action_date && String(r.next_action_date) < today) s.overdue_next_actions += 1;
      return {
        activity_date: r.activity_date,
        type: r.type,
        purpose: r.purpose,
        outcome: r.outcome,
        notes: r.notes,
        next_action_date: r.next_action_date,
        sales_name: salesName,
        account_name: (r.accounts as { name?: string } | null)?.name ?? null,
        cost: Number(r.cost ?? 0),
        has_evidence: Boolean(r.evidence_url),
      };
    });
    const summaryRows = Object.entries(summary).map(([user_id, s]) => ({
      user_id,
      sales_name: s.sales_name,
      activity_count_by_type: s.by_type,
      total_cost: s.total_cost,
      overdue_next_actions: s.overdue_next_actions,
    }));
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            date_from,
            date_to: date_to ?? date_from,
            timezone: "Asia/Jakarta",
            count: rows.length,
            activities: rows,
            summary_by_sales_person: summaryRows,
          }),
        },
      ],
    };
  },
});
