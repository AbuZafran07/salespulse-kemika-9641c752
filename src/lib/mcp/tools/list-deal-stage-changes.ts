import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";
import { fetchAll } from "../fetch-all";

export default defineTool({
  name: "list_deal_stage_changes",
  title: "List deal stage changes",
  description:
    "Deal activity in a time window: stage changes from the audit log plus deals created in the window (change_type 'new'). Stage changes into po_secured are flagged 'won', into lost 'lost'. For 'new' rows, to_stage is the stage at creation taken from the audit INSERT record; when no such record exists, the creation-time stage is unknown and the deal's present stage is reported as 'current_stage' instead. Dates are UTC timestamps; 'until' defaults to now. If the signed-in user is not allowed to read the audit log, an error explains that.",
  inputSchema: {
    since: z.string().describe("ISO date or timestamp; include changes at or after this moment (e.g. 2026-10-01)."),
    until: z.string().optional().describe("ISO date or timestamp; exclusive end. Defaults to now."),
    sales_user_id: z.string().uuid().optional().describe("Filter by sales person (deals.sales_id)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ since, until, sales_user_id }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    const supabase = supabaseForUser(ctx);
    const untilIso = until ?? new Date().toISOString();

    // Stage changes from the audit log.
    const audit = await fetchAll((from, to) =>
      supabase
        .from("audit_logs")
        .select("record_id,changed_fields,old_data,new_data,changed_by,changed_at")
        .eq("table_name", "deals")
        .contains("changed_fields", ["stage"])
        .gte("changed_at", since)
        .lt("changed_at", untilIso)
        .order("changed_at")
        .range(from, to),
    );
    if (audit.error) {
      return {
        content: [
          {
            type: "text",
            text: `Could not read audit_logs: ${audit.error}. The signed-in user may not have permission to read the audit log; ask an administrator if you need access.`,
          },
        ],
        isError: true,
      };
    }

    // Deals created in the window.
    let createdQ = supabase
      .from("deals")
      .select("id,name,reference_number,segment,value,stage,sales_id,created_at,accounts(name)")
      .gte("created_at", since)
      .lt("created_at", untilIso)
      .order("created_at");
    if (sales_user_id) createdQ = createdQ.eq("sales_id", sales_user_id);
    const { data: created, error: createdError } = await createdQ;
    if (createdError) return { content: [{ type: "text", text: createdError.message }], isError: true };

    type AuditRow = {
      record_id: string;
      old_data: Record<string, unknown> | null;
      new_data: Record<string, unknown> | null;
      changed_by: string | null;
      changed_at: string;
    };
    let auditRows = (audit.data as AuditRow[]) ?? [];
    if (sales_user_id) auditRows = auditRows.filter((r) => r.new_data?.sales_id === sales_user_id || r.old_data?.sales_id === sales_user_id);

    // Resolve names: deals, accounts, profiles.
    const dealIds = [...new Set(auditRows.map((r) => r.record_id))];
    const dealInfo: Record<string, { name: string | null; reference_number: string | null; segment: string | null; account_name: string | null }> = {};
    if (dealIds.length) {
      const { data: deals } = await supabase.from("deals").select("id,name,reference_number,segment,accounts(name)").in("id", dealIds);
      for (const d of deals ?? []) {
        dealInfo[d.id] = {
          name: d.name,
          reference_number: d.reference_number,
          segment: d.segment,
          account_name: (d.accounts as { name?: string } | null)?.name ?? null,
        };
      }
    }
    const userIds = [...new Set([
      ...auditRows.map((r) => r.changed_by),
      ...auditRows.map((r) => (r.new_data?.sales_id ?? r.old_data?.sales_id) as string | undefined),
      ...(created ?? []).map((d) => d.sales_id),
    ].filter(Boolean))] as string[];
    const names: Record<string, string> = {};
    if (userIds.length) {
      const { data: profs } = await supabase.from("profiles").select("user_id,full_name").in("user_id", userIds);
      for (const p of profs ?? []) names[p.user_id] = p.full_name;
    }

    const changes = auditRows.map((r) => {
      const fromStage = (r.old_data?.stage as string) ?? null;
      const toStage = (r.new_data?.stage as string) ?? null;
      const info = dealInfo[r.record_id] ?? { name: null, reference_number: null, segment: null, account_name: null };
      const salesId = (r.new_data?.sales_id ?? r.old_data?.sales_id) as string | undefined;
      return {
        change_type: toStage === "po_secured" ? "won" : toStage === "lost" ? "lost" : "stage_change",
        deal_id: r.record_id,
        reference_number: (r.new_data?.reference_number as string) ?? info.reference_number,
        deal_name: (r.new_data?.name as string) ?? info.name,
        account_name: info.account_name,
        segment: (r.new_data?.segment as string) ?? info.segment,
        sales_name: salesId ? names[salesId] ?? null : null,
        from_stage: fromStage,
        to_stage: toStage,
        value: Number(r.new_data?.value ?? r.old_data?.value ?? 0),
        changed_at: r.changed_at,
        changed_by_name: r.changed_by ? names[r.changed_by] ?? null : null,
      };
    });
    // Initial stage for "new" rows: prefer the audit INSERT record; when the audit
    // log has no INSERT for the deal, the creation-time stage is unknown, so report
    // the deal's current stage under "current_stage" instead of a misleading to_stage.
    const createdIds = (created ?? []).map((d) => d.id);
    const initialStage: Record<string, string> = {};
    if (createdIds.length) {
      const { data: inserts } = await supabase
        .from("audit_logs")
        .select("record_id,new_data")
        .eq("table_name", "deals")
        .eq("action", "INSERT")
        .in("record_id", createdIds);
      for (const r of inserts ?? []) {
        const s = (r.new_data as Record<string, unknown> | null)?.stage;
        if (typeof s === "string") initialStage[r.record_id] = s;
      }
    }
    const createdRows = (created ?? []).map((d) => {
      const base = {
        change_type: "new",
        deal_id: d.id,
        reference_number: d.reference_number,
        deal_name: d.name,
        account_name: (d.accounts as { name?: string } | null)?.name ?? null,
        segment: d.segment,
        sales_name: names[d.sales_id] ?? null,
        from_stage: null,
        value: Number(d.value ?? 0),
        changed_at: d.created_at,
        changed_by_name: null,
      };
      return initialStage[d.id]
        ? { ...base, to_stage: initialStage[d.id] }
        : { ...base, current_stage: d.stage };
    });
    const rows = [...changes, ...createdRows].sort((a, b) => a.changed_at.localeCompare(b.changed_at));
    return {
      content: [
        { type: "text", text: JSON.stringify({ since, until: untilIso, count: rows.length, changes: rows }) },
      ],
    };
  },
});
