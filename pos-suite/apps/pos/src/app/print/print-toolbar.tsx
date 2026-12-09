"use client";
import { useEffect } from "react";
import Link from "next/link";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Screen-only toolbar: print, switch paper size. Opens the print dialog once on load when asked. */
export function PrintToolbar({ autoPrint, sizeLinks, extra }: { autoPrint?: boolean; sizeLinks?: { href: string; label: string; active: boolean }[]; extra?: React.ReactNode }) {
  useEffect(() => {
    if (autoPrint) {
      const t = setTimeout(() => window.print(), 300);
      return () => clearTimeout(t);
    }
  }, [autoPrint]);
  return (
    <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-canvas px-4 py-2">
      <Button size="sm" onClick={() => window.print()}><Printer /> Print</Button>
      {sizeLinks?.map((l) => (
        <Link key={l.href} href={l.href} className={`rounded px-2 py-1 text-[13px] ${l.active ? "bg-surface font-medium text-ink shadow-sm" : "text-muted hover:text-ink"}`}>{l.label}</Link>
      ))}
      <div className="ml-auto flex items-center gap-2">{extra}</div>
    </div>
  );
}
