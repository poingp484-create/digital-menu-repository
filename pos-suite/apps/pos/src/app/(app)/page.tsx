import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { homePath } from "@/lib/nav";

// The owner/admin Overview dashboard is added in a later step; until then everyone lands on their home screen.
export default async function Home() {
  const s = await requireSession();
  const home = homePath(s.perms);
  redirect(home === "/" ? "/billing" : home);
}
