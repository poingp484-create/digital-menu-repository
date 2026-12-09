import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui/page";
import type { ShiftSummaryData } from "@/components/shifts/shift-summary";
import { MyShiftClient } from "./my-shift-client";

export const metadata = { title: "My Shift" };

export default async function MyShiftPage({ searchParams }: { searchParams: Promise<{ closed?: string }> }) {
  const s = await requirePagePermission("shifts.own");
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const [{ data: summary }, { data: registers }, { data: recent }] = await Promise.all([
    supabase.rpc("shift_summary", {}),
    supabase.from("registers").select("id, name").eq("active", true).order("name"),
    supabase.from("shifts").select("id, opened_at, closed_at, status").eq("user_id", s.user.id).eq("status", "closed").order("opened_at", { ascending: false }).limit(10),
  ]);
  let closed: ShiftSummaryData | null = null;
  if (sp.closed && /^[0-9a-f-]{36}$/i.test(sp.closed)) {
    const { data } = await supabase.rpc("shift_summary", { p_shift_id: sp.closed });
    closed = (data as unknown as ShiftSummaryData) ?? null;
  }
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="My Shift" description="Start your shift with the opening cash, and count the drawer when you finish." />
      <MyShiftClient
        open={(summary as unknown as ShiftSummaryData) ?? null}
        closed={closed}
        registers={registers ?? []}
        recent={recent ?? []}
        canSeeExpected={s.perms.has("cash.manage")}
      />
    </div>
  );
}
