import { requireSession } from "@/lib/session";

/** Print views: no navigation, white page, sized for A4 or 80 mm receipt paper. */
export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return <div className="min-h-screen bg-white text-black">{children}</div>;
}
