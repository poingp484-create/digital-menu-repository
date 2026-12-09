import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badge = cva("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide", {
  variants: {
    tone: {
      neutral: "bg-canvas text-ink-2 border border-line",
      success: "bg-success-soft text-success",
      warning: "bg-warning-soft text-warning",
      danger: "bg-danger-soft text-danger",
      info: "bg-info-soft text-info",
      accent: "bg-accent-soft text-accent",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...props} />;
}

const STATUS_TONES: Record<string, VariantProps<typeof badge>["tone"]> = {
  completed: "success", active: "success", approved: "success", balanced: "success", resolved: "success", executed: "success",
  open: "info", pending: "warning", pending_approval: "warning", partially_refunded: "warning", within_tolerance: "info",
  suspended: "warning", cancelled: "danger", refunded: "danger", rejected: "danger", deactivated: "neutral",
  disputed: "danger", voided: "neutral", closed: "neutral", archived: "neutral",
  draft: "neutral", ordered: "info", partially_received: "warning", received: "success", applied: "success", recorded: "success",
  submitted: "info", paid: "success", partial: "warning", unpaid: "danger", matched: "success", awaiting_approval: "warning", not_counted: "neutral",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{status.replaceAll("_", " ")}</Badge>;
}
