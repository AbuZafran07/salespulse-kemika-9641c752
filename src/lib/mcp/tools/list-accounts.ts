import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";

export default defineTool({
  name: "list_accounts",
  title: "List customers",
  description: "List customer accounts visible to the signed-in user, optionally filtered by search text or segment.",
  inputSchema: {
    search: z.string().optional().describe("Matches customer name or customer ID."),
    segment: z.enum(["B2G", "B2B", "B2C"]).optional(),
    limit: z.number().int().min(1).max(200).default(50),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ search, segment, limit }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    let q = supabaseForUser(ctx)
      .from("accounts")
      .select("id,customer_id,name,type,segment,region,city,status")
      .order("name")
      .limit(limit);
    if (segment) q = q.eq("segment", segment);
    if (search) {
      const s = search.replace(/[,()]/g, " ");
      q = q.or(`name.ilike.%${s}%,customer_id.ilike.%${s}%`);
    }
    const { data, error } = await q;
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };
    return { content: [{ type: "text", text: JSON.stringify(data) }] };
  },
});
