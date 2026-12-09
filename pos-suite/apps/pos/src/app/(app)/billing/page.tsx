import { Suspense } from "react";
import { requirePagePermission } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { BillingClient } from "./billing-client";

export const metadata = { title: "Billing" };

export default async function BillingPage() {
  const s = await requirePagePermission("sales.create");
  const supabase = await supabaseServer();
  const [{ data: location }, { data: shift }] = await Promise.all([
    supabase.from("locations").select("id").eq("is_default", true).maybeSingle(),
    supabase.from("shifts").select("register_id").eq("user_id", s.user.id).eq("status", "open").maybeSingle(),
  ]);
  let registerId = shift?.register_id ?? null;
  if (!registerId) {
    const { data: reg } = await supabase.from("registers").select("id").eq("active", true).order("created_at").limit(1).maybeSingle();
    registerId = reg?.id ?? null;
  }
  return (
    <Suspense>
      <BillingClient defaultLocationId={location?.id ?? null} registerId={registerId} />
    </Suspense>
  );
}
