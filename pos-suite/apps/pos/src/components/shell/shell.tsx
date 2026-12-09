"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Menu, LogOut, UserCircle, X } from "lucide-react";
import { ROLE_LABELS, type AppRole, formatDateTime } from "@pos-suite/shared";
import { cn } from "@/lib/utils";
import { logout } from "@/app/login/actions";
import { clearCachedPages } from "@/lib/offline/pages-cache";
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { NAV_ICONS } from "./icons";
import { useSession } from "./session-context";
import { ConnectionStatus } from "./connection-status";
import type { NavIcon } from "@/lib/nav";

export function Shell({ nav, pendingApprovals, children }: {
  nav: { href: string; label: string; icon: NavIcon }[]; pendingApprovals: number; children: React.ReactNode;
}) {
  const path = usePathname();
  const s = useSession();
  const [open, setOpen] = useState(false);
  const isBilling = path.startsWith("/billing");
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

  const sidebar = (
    <nav aria-label="Main" className="flex h-full flex-col bg-nav text-nav-text">
      <div className="flex h-14 items-center gap-2.5 border-b border-white/10 px-4">
        <div className="grid size-7 place-items-center rounded bg-accent text-xs font-bold text-white">P</div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-white">{s.business.display_name}</div>
          <div className="text-[11px] text-nav-text/70">Point of sale</div>
        </div>
      </div>
      <ul className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {nav.map((item) => {
          const Icon = NAV_ICONS[item.icon];
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => setOpen(false)}
                aria-current={active(item.href) ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center gap-3 rounded-md px-3 text-[13.5px] transition-colors",
                  active(item.href) ? "bg-nav-2 text-white" : "hover:bg-nav-2/60 hover:text-white",
                )}
              >
                <Icon className="size-4 shrink-0 opacity-80" />
                <span className="flex-1 truncate">{item.label}</span>
                {item.href === "/approvals" && pendingApprovals > 0 ? (
                  <span className="num rounded bg-warning px-1.5 text-[11px] font-semibold text-white">{pendingApprovals}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="no-print sticky top-0 hidden h-screen lg:block">{sidebar}</aside>
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64">{sidebar}</div>
          <button className="absolute left-[268px] top-3 rounded bg-surface p-1.5" onClick={() => setOpen(false)} aria-label="Close menu">
            <X className="size-4" />
          </button>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface px-3 sm:px-5">
          <button className="rounded p-1.5 hover:bg-canvas lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3 text-sm">
            {s.openShift ? (
              <Link href="/my-shift" className="hidden items-center gap-2 rounded-md border border-success/30 bg-success-soft px-2.5 py-1 text-[12.5px] text-success sm:flex">
                <span className="size-1.5 rounded-full bg-success" /> Shift open since {formatDateTime(s.openShift.opened_at)}
              </Link>
            ) : s.perms.has("shifts.own") ? (
              <Link href="/my-shift" className="hidden items-center gap-2 rounded-md border border-line px-2.5 py-1 text-[12.5px] text-muted sm:flex">
                <span className="size-1.5 rounded-full bg-muted" /> No open shift
              </Link>
            ) : null}
          </div>
          <ConnectionStatus />
          <Dropdown>
            <DropdownTrigger className="flex items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-canvas">
              <UserCircle className="size-5 text-muted" />
              <span className="hidden text-[13px] leading-tight sm:block">
                <span className="block font-medium text-ink">{s.user.full_name}</span>
                <span className="block text-[11px] text-muted">{ROLE_LABELS[s.user.role as AppRole]} · {s.user.employee_code}</span>
              </span>
            </DropdownTrigger>
            <DropdownContent>
              <DropdownItem asChild><Link href="/profile"><UserCircle /> My profile</Link></DropdownItem>
              <DropdownSeparator />
              <DropdownItem onSelect={async () => { await clearCachedPages(); await logout(); }}><LogOut /> Sign out</DropdownItem>
            </DropdownContent>
          </Dropdown>
        </header>
        <main className={cn("min-w-0 flex-1", isBilling ? "" : "mx-auto w-full max-w-[1400px] p-3 sm:p-5")}>{children}</main>
      </div>
    </div>
  );
}
