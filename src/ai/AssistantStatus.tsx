import { CircleAlert, LoaderCircle, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TurnStatus } from "./assistant";

const LOOK = {
  working: { icon: LoaderCircle, label: "Claude is working", className: "animate-spin text-muted-foreground" },
  replied: { icon: MessageCircle, label: "Claude replied", className: "text-primary" },
  failed: { icon: CircleAlert, label: "Claude couldn't finish", className: "text-destructive" },
  stopped: { icon: MessageCircle, label: "Stopped", className: "text-muted-foreground" },
} satisfies Record<TurnStatus, unknown>;

/** The state of an item's chat, for its row. Nothing when it has none. */
export function AssistantStatus({ status, className }: { status?: TurnStatus; className?: string }) {
  if (!status) return null;
  const { icon: Icon, label, className: look } = LOOK[status];
  return (
    <span className={cn("assistant-status inline-flex flex-none self-center", className)} role="img" aria-label={label} title={label} data-status={status}>
      <Icon className={cn("size-3.5", look)} />
    </span>
  );
}
