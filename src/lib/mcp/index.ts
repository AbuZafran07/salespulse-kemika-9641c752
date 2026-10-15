import { auth, defineMcp } from "@lovable.dev/mcp-js";
import listDeals from "./tools/list-deals";
import listAccounts from "./tools/list-accounts";
import salesSummary from "./tools/sales-summary";
import listSalesTargets from "./tools/list-sales-targets";
import salesByMonth from "./tools/sales-by-month";
import salesVsTarget from "./tools/sales-vs-target";

const projectRef = import.meta.env.VITE_SUPABASE_PROJECT_ID ?? "project-ref-unset";

export default defineMcp({
  name: "sales-pulse",
  title: "Sales Pulse",
  version: "0.1.0",
  instructions:
    "Read-only tools for KEMIKA Sales Pulse. Use list_deals for pipeline deals, list_accounts for customers, sales_summary for yearly sales and gross profit per segment, list_sales_targets for monthly revenue/margin targets per sales person, sales_by_month for invoiced sales and gross profit per month and segment, and sales_vs_target for actual versus target grouped by segment or sales person (basis "deals" = won deals by expected close date, like the dashboard, or "invoices"), with revenue achievement % and margin % versus target margin %. Amounts are IDR; margin_target is a percentage. Results respect the signed-in user's access rights.",
  auth: auth.oauth.issuer({
    issuer: `https://${projectRef}.supabase.co/auth/v1`,
    acceptedAudiences: "authenticated",
  }),
  tools: [listDeals, listAccounts, salesSummary, listSalesTargets, salesByMonth, salesVsTarget],
});
