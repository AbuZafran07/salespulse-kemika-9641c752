// Edge Function: kemi-export
// GET /functions/v1/kemi-export
// Endpoint publik read-only untuk aplikasi KEMI.
// Autentikasi: header `x-kemi-secret` dicocokkan timing-safe dengan KEMI_EXPORT_SECRET.
// Catatan privasi: TIDAK mengembalikan data pribadi (NIK, alamat, kontak PIC, email, gaji).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { timingSafeEqual } from "https://deno.land/std@0.224.0/crypto/timing_safe_equal.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-kemi-secret",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

const enc = new TextEncoder();

function secretMatches(provided: string | null, expected: string): boolean {
  // Hash kedua nilai dulu agar panjang selalu sama (timing-safe untuk panjang berbeda).
  const a = enc.encode(provided ?? "");
  const b = enc.encode(expected);
  const len = Math.max(a.length, b.length, 32);
  const pa = new Uint8Array(len);
  const pb = new Uint8Array(len);
  pa.set(a.subarray(0, len));
  pb.set(b.subarray(0, len));
  const lenEqual = a.length === b.length;
  const bytesEqual = timingSafeEqual(pa, pb);
  return lenEqual && bytesEqual;
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const ACTIVE_STAGES = ["prospect", "quotation", "negotiation", "po_secured"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "GET") {
    return json(405, { error: "Method not allowed" });
  }

  const expected = Deno.env.get("KEMI_EXPORT_SECRET");
  if (!expected) {
    console.error("KEMI_EXPORT_SECRET not configured");
    return json(500, { error: "Server misconfiguration" });
  }
  if (!secretMatches(req.headers.get("x-kemi-secret"), expected)) {
    return json(401, { error: "Unauthorized" });
  }

  try {
    const url = new URL(req.url);
    const year = parseInt(
      url.searchParams.get("year") || String(new Date().getUTCFullYear()),
      10,
    );
    if (!Number.isFinite(year) || year < 2000 || year > 2100) {
      return json(400, { error: "Invalid year" });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );

    const [dealsRes, invoicesRes, accountsRes] = await Promise.all([
      supabase
        .from("deals")
        .select("stage, segment, value, expected_close_date"),
      supabase
        .from("invoices")
        .select("segment, net_sales, gross_profit, issue_date, paid_date")
        .gte("issue_date", `${year}-01-01`)
        .lte("issue_date", `${year}-12-31`),
      supabase.from("accounts").select("segment, region, type"),
    ]);

    if (dealsRes.error || invoicesRes.error || accountsRes.error) {
      console.error(
        "Query error",
        dealsRes.error ?? invoicesRes.error ?? accountsRes.error,
      );
      return json(500, { error: "Failed to load data" });
    }

    const deals = dealsRes.data ?? [];
    const invoices = invoicesRes.data ?? [];
    const accounts = accountsRes.data ?? [];

    const num = (v: unknown) => Number(v) || 0;
    const tally = <T>(rows: T[], key: (r: T) => string) => {
      const m: Record<string, number> = {};
      rows.forEach((r) => {
        const k = key(r) || "unknown";
        m[k] = (m[k] || 0) + 1;
      });
      return m;
    };

    const pipelineByStage: Record<string, { count: number; value: number }> = {};
    deals.forEach((d: any) => {
      const k = d.stage || "unknown";
      pipelineByStage[k] = pipelineByStage[k] || { count: 0, value: 0 };
      pipelineByStage[k].count += 1;
      pipelineByStage[k].value += num(d.value);
    });

    const openDeals = deals.filter((d: any) => ACTIVE_STAGES.includes(d.stage));

    const revenueBySegment: Record<
      string,
      { net_sales: number; gross_profit: number; invoice_count: number }
    > = {};
    let netSales = 0;
    let grossProfit = 0;
    let outstanding = 0;
    invoices.forEach((i: any) => {
      const k = i.segment || "unknown";
      revenueBySegment[k] = revenueBySegment[k] ||
        { net_sales: 0, gross_profit: 0, invoice_count: 0 };
      revenueBySegment[k].net_sales += num(i.net_sales);
      revenueBySegment[k].gross_profit += num(i.gross_profit);
      revenueBySegment[k].invoice_count += 1;
      netSales += num(i.net_sales);
      grossProfit += num(i.gross_profit);
      if (!i.paid_date) outstanding += num(i.net_sales);
    });

    const monthlyRevenue = Array.from({ length: 12 }, (_, m) => {
      const month = `${year}-${String(m + 1).padStart(2, "0")}`;
      const rows = invoices.filter((i: any) =>
        String(i.issue_date).slice(0, 7) === month
      );
      return {
        month,
        net_sales: rows.reduce((s: number, i: any) => s + num(i.net_sales), 0),
        gross_profit: rows.reduce(
          (s: number, i: any) => s + num(i.gross_profit),
          0,
        ),
      };
    });

    return json(200, {
      generated_at: new Date().toISOString(),
      year,
      currency: "IDR",
      accounts: {
        total: accounts.length,
        by_segment: tally(accounts, (a: any) => a.segment),
        by_region: tally(accounts, (a: any) => a.region),
        by_type: tally(accounts, (a: any) => a.type),
      },
      pipeline: {
        open_count: openDeals.length,
        open_value: openDeals.reduce((s, d: any) => s + num(d.value), 0),
        by_stage: pipelineByStage,
      },
      revenue: {
        net_sales: netSales,
        gross_profit: grossProfit,
        gross_margin_pct: netSales > 0 ? (grossProfit / netSales) * 100 : 0,
        outstanding_ar: outstanding,
        invoice_count: invoices.length,
        by_segment: revenueBySegment,
        monthly: monthlyRevenue,
      },
    });
  } catch (e) {
    console.error("kemi-export error", e);
    return json(500, { error: "Internal error" });
  }
});
