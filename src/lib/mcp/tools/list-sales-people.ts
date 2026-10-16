import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";

export default defineTool({
  name: "list_sales_people",
  title: "List sales people",
  description:
    "List sales people visible to the signed-in user: user_id, full_name, segment, is_active. No email or phone. By default only active people.",
  inputSchema: {
    include_inactive: z.boolean().default(false).describe("Also include inactive people."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ include_inactive }, ctx) => {
    if (!ctx.isAuthenticated()) return { content: [{ type: "text", text: "Not authenticated" }], isError: true };
    const supabase = supabaseForUser(ctx);
    let q = supabase.from("profiles").select("user_id,full_name,segment,is_active").order("full_name");
    if (!include_inactive) q = q.eq("is_active", true);
    const { data, error } = await q;
    if (error) return { content: [{ type: "text", text: error.message }], isError: true };
    const rows = (data ?? []).map((p) => ({
      user_id: p.user_id,
      full_name: p.full_name,
      segment: p.segment,
      is_active: p.is_active,
    }));
    return { content: [{ type: "text", text: JSON.stringify({ count: rows.length, sales_people: rows }) }] };
  },
});
