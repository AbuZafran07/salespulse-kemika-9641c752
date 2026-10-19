import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";

// days_in_stage is intentionally NOT selected from the table: the stored column is
// unreliable, so the tool computes it from the audit log (see below) instead.
const DEAL_COLUMNS =
  "id,name,reference_number,stage,segment,value,expected_margin,probability,expected_close_date,po_number,wms_so_number,ar_invoice_number,sales_id,created_at,updated_at,lost_reason,accounts(name)";

export default defineTool({
  name: "list_deals",
  title: "List deals",
  description:
    "List pipeline deals visible to the signed-in user, optionally filtered by stage, segment, sales person, search text, expected close date range, or last update. Supports paging via offset and returns total_count. Each deal includes days_in_stage, computed as whole days since the deal's last stage change in the audit log (or since created_at if none is recorded), plus last_stage_change_at (null when no stage change is recorded). The stored deals.days_in_stage column is intentionally not used.",
  inputSchema: {
    stage: z.string().optional().describe("Stage, e.g. prospect, quotation, negotiation, po_secured, invoice_issued, lost."),
    segment: z.enum(["B2G", "B2B", "B2C"]).optional(),
    search: z.string().optional().describe("Matches deal name or REF number."),
    sales_user_id: z.string().uuid().optional().describe("Filter by sales person (deals.sales_id)."),
    close_date_from: z.string().optional().describe("YYYY-MM-DD; expected_close_date on or after this date."),
    close_date_to: z.string().optional().describe("YYYY-MM-DD; expected_close_date before the day after this date (inclusive end)."),
    updated_since: z.string().optional().describe("ISO date or timestamp; updated_at on or after this moment."),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0).describe("Skip this many rows for paging."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ stage, segment, search, sales_user_id, close_date_from, close_date_to, updated_since, limit, offset }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    const supabase = supabaseForUser(ctx);
    let q = supabase
      .from("deals")
      .select(DEAL_COLUMNS, { count: "exact" })
      .order("expected_close_date", { ascending: true })
      .range(offset, offset + limit - 1);
    if (stage) q = q.eq("stage", stage);
    if (segment) q = q.eq("segment", segment);
    if (sales_user_id) q = q.eq("sales_id", sales_user_id);
    if (close_date_from) q = q.gte("expected_close_date", close_date_from);
    if (close_date_to) {
      // Inclusive end: expected_close_date before the day after close_date_to.
      const d = new Date(`${close_date_to}T00:00:00Z`);
      if (!Number.isNaN(d.getTime())) {
        d.setUTCDate(d.getUTCDate() + 1);
        q = q.lt("expected_close_date", d.toISOString().slice(0, 10));
      } else {
        q = q.lte("expected_close_date", close_date_to);
      }
    }
    if (updated_since) q = q.gte("updated_at", updated_since);
    if (search) q = q.or(`name.ilike.%${search.replace(/[,()]/g, " ")}%,reference_number.ilike.%${search.replace(/[,()]/g, " ")}%`);
    const { data, error, count } = await q;
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };
    const ids = [...new Set((data ?? []).map((d) => d.sales_id).filter(Boolean))] as string[];
    const names: Record<string, string> = {};
    if (ids.length) {
      const { data: profs } = await supabase.from("profiles").select("user_id,full_name").in("user_id", ids);
      for (const p of profs ?? []) names[p.user_id] = p.full_name;
    }
    // Compute days_in_stage from the audit log: whole days since the deal's last
    // stage change; falls back to created_at when no stage change is recorded.
    // The stored deals.days_in_stage column is unreliable, so it is not returned.
    const dealIds = (data ?? []).map((d) => d.id);
    const lastStageChange: Record<string, string> = {};
    if (dealIds.length) {
      const { data: stageChanges } = await supabase
        .from("audit_logs")
        .select("record_id,changed_at")
        .eq("table_name", "deals")
        .contains("changed_fields", ["stage"])
        .in("record_id", dealIds)
        .order("changed_at", { ascending: false });
      for (const r of stageChanges ?? []) {
        if (!(r.record_id in lastStageChange)) lastStageChange[r.record_id] = r.changed_at;
      }
    }
    const todayUtc = new Date().toISOString().slice(0, 10);
    const rows = (data ?? []).map((d) => {
      const basis = lastStageChange[d.id] ?? d.created_at;
      const basisDate = String(basis).slice(0, 10);
      const days = Math.max(
        Math.floor((Date.parse(`${todayUtc}T00:00:00Z`) - Date.parse(`${basisDate}T00:00:00Z`)) / 86400000),
        0,
      );
      return {
        ...d,
        sales_name: d.sales_id ? names[d.sales_id] ?? null : null,
        days_in_stage: days,
        last_stage_change_at: lastStageChange[d.id] ?? null,
      };
    });
    return {
      content: [{ type: "text", text: JSON.stringify({ total_count: count ?? rows.length, count: rows.length, offset, limit, deals: rows }) }],
    };
  },
});
