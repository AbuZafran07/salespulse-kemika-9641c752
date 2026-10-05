import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";

export default defineTool({
  name: "list_deals",
  title: "List deals",
  description: "List pipeline deals visible to the signed-in user, optionally filtered by stage, segment, or search text.",
  inputSchema: {
    stage: z.string().optional().describe("Stage, e.g. prospect, quotation, negotiation, po_secured, invoice_issued, lost."),
    segment: z.enum(["B2G", "B2B", "B2C"]).optional(),
    search: z.string().optional().describe("Matches deal name or REF number."),
    limit: z.number().int().min(1).max(200).default(50),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ stage, segment, search, limit }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    let q = supabaseForUser(ctx)
      .from("deals")
      .select("id,name,reference_number,stage,segment,value,expected_margin,probability,expected_close_date,po_number,wms_so_number,ar_invoice_number,accounts(name)")
      .order("expected_close_date", { ascending: true })
      .limit(limit);
    if (stage) q = q.eq("stage", stage);
    if (segment) q = q.eq("segment", segment);
    if (search) q = q.or(`name.ilike.%${search.replace(/[,()]/g, " ")}%,reference_number.ilike.%${search.replace(/[,()]/g, " ")}%`);
    const { data, error } = await q;
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };
    return { content: [{ type: "text", text: JSON.stringify(data) }] };
  },
});
