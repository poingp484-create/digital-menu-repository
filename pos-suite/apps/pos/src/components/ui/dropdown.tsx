"use client";
import * as DM from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";

export const Dropdown = DM.Root;
export const DropdownTrigger = DM.Trigger;

export function DropdownContent({ children, align = "end" }: { children: React.ReactNode; align?: "start" | "end" }) {
  return (
    <DM.Portal>
      <DM.Content align={align} sideOffset={6} className="z-50 min-w-44 rounded-md border border-line bg-surface p-1 shadow-md">
        {children}
      </DM.Content>
    </DM.Portal>
  );
}

export function DropdownItem({ className, ...props }: DM.DropdownMenuItemProps) {
  return (
    <DM.Item
      className={cn("flex cursor-pointer select-none items-center gap-2 rounded px-2 py-1.5 text-sm text-ink outline-none data-[highlighted]:bg-canvas [&_svg]:size-4", className)}
      {...props}
    />
  );
}

export const DropdownSeparator = () => <DM.Separator className="my-1 h-px bg-line" />;

/** "⋯" menu for table rows. */
export function ActionMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DM.Root>
      <DM.Trigger aria-label={label} className="inline-grid size-8 place-items-center rounded-md text-muted hover:bg-canvas hover:text-ink">
        <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </DM.Trigger>
      <DropdownContent>{children}</DropdownContent>
    </DM.Root>
  );
}

export function MenuItem({ danger, className, ...props }: DM.DropdownMenuItemProps & { danger?: boolean }) {
  return <DropdownItem className={cn(danger && "text-danger", className)} {...props} />;
}
