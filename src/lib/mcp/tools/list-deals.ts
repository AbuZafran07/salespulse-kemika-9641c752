import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";

// Compute age from the caller-visible deal timestamp, not restricted audit logs
// or the stored counter (which can lag until nightly maintenance).
const DEAL_COLUMNS =
  "id,name,reference_number,stage,segment,value,expected_margin,probability,expected_close_date,po_number,wms_so_number,ar_invoice_number,sales_id,created_at,updated_at,stage_changed_at,lost_reason,accounts(name)";

export default defineTool({
  name: "list_deals",
  title: "List deals",
  description:
    "List pipeline deals visible to the signed-in user, optionally filtered by stage, segment, sales person, search text, expected close date range, or last update. Supports paging via offset and returns total_count. days_in_stage is elapsed whole days since deals.stage_changed_at, maintained on stage updates, with created_at fallback when absent; days_in_stage_basis identifies the source. last_stage_change_at is the stage timestamp or null. Legacy stage timestamps were backfilled from updated_at and may be approximate; created_at fallback measures deal age, not a verified stage duration. No audit-log access is required and the stored days_in_stage counter is not used.",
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
    const now = Date.now();
    const rows = (data ?? []).map((d) => {
      const basis = d.stage_changed_at ?? d.created_at;
      const basisTime = Date.parse(basis);
      const days = Number.isFinite(basisTime)
        ? Math.max(Math.floor((now - basisTime) / 86400000), 0)
        : null;
      return {
        ...d,
        sales_name: d.sales_id ? names[d.sales_id] ?? null : null,
        days_in_stage: days,
        last_stage_change_at: d.stage_changed_at ?? null,
        days_in_stage_basis: d.stage_changed_at ? "stage_changed_at" : "created_at",
      };
    });
    return {
      content: [{ type: "text", text: JSON.stringify({ total_count: count ?? rows.length, count: rows.length, offset, limit, aging_note: "Legacy stage_changed_at values were backfilled from updated_at and may be approximate. A created_at fallback is deal age, not a verified stage duration.", deals: rows }) }],
    };
  },
});
