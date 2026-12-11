import { ChevronDown, CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { ago } from "../sdk/schedule";
import { useSource } from "../sdk/useSource";
import { type Check, type CheckStatus, fetchChecks, headline, problemDetail, sortChecks, summarize, until } from "./healthchecks";
import type { WidgetModule, WidgetProps } from "./types";

const DOT: Record<CheckStatus, string> = {
  up: "bg-emerald-500",
  grace: "bg-warning",
  down: "bg-destructive",
  new: "bg-muted-foreground/40",
  paused: "bg-muted-foreground/40",
};

const HEAD = {
  ok: { Icon: CircleCheck, text: "text-emerald-400" },
  warn: { Icon: CircleAlert, text: "text-warning" },
  alert: { Icon: CircleX, text: "text-destructive" },
};

/** "2h ago · next in 5h" for a healthy check. */
function when(c: Check, now: number): string {
  if (c.started) return "running";
  if (c.status === "paused") return "paused";
  const parts = [];
  if (c.last_ping) parts.push(ago(now - Date.parse(c.last_ping)));
  if (c.next_ping) parts.push(`next ${until(Date.parse(c.next_ping) - now)}`);
  return parts.join(" · ") || "never pinged";
}

const isProblem = (s: CheckStatus) => s === "down" || s === "grace";

function HealthchecksWidget({ config, setAttention }: WidgetProps) {
  const intervalSec = Math.max(30, Number(config.intervalSec ?? 60));
  const { data, error } = useSource(fetchChecks, { intervalSec, key: "healthchecks" });
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (data) {
      const s = summarize(data);
      setAttention(s.attention, s.message);
    } else if (error) setAttention("warn", "Healthchecks fetch failed");
  }, [data, error, setAttention]);

  if (error && !data) return <div className="px-(--pad) text-sm text-muted-foreground">⚠︎ {error}</div>;
  if (!data) return <div className="px-(--pad) text-sm text-muted-foreground">Loading…</div>;

  const now = new Date();
  const { attention } = summarize(data);
  const { Icon, text } = HEAD[attention];
  const checks = sortChecks(data);
  const problems = checks.filter((c) => isProblem(c.status));
  const rest = checks.filter((c) => !isProblem(c.status));
  const upCount = rest.filter((c) => c.status === "up").length;

  return (
    <div className="healthchecks box-border flex h-full flex-col gap-3 overflow-auto px-(--pad) pt-0.5 pb-(--pad)">
      <div className="flex items-center gap-2">
        <div className={cn("healthchecks-summary flex min-w-0 flex-1 items-center gap-2 text-base font-medium", text)}>
          <Icon className="size-5 shrink-0" />
          {headline(data)}
        </div>
        {rest.length > 0 && (
          <button
            type="button"
            className="healthchecks-toggle flex shrink-0 cursor-pointer appearance-none items-center gap-1 border-0 bg-transparent p-0 text-xs text-muted-foreground [font-family:inherit] hover:text-foreground"
            aria-label={expanded ? "Show less" : "Show details"}
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
          >
            {problems.length > 0 && `${upCount} up`}
            <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
          </button>
        )}
      </div>
      {problems.map((c) => (
        <div key={c.name} className="healthchecks-problem flex flex-col gap-0.5 text-sm">
          <div className="flex items-center gap-2">
            <span className={cn("size-2 shrink-0 rounded-full", DOT[c.status])} />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            <span className={cn("shrink-0 text-xs", c.status === "down" ? "text-destructive" : "text-warning")}>
              {c.status === "down" ? "Down" : "Late"}
            </span>
          </div>
          <div className="pl-4 text-xs text-muted-foreground">{problemDetail(c, now)}</div>
        </div>
      ))}
      {rest.length > 0 && !expanded && (
        <button
          type="button"
          className="healthchecks-cards grid cursor-pointer appearance-none grid-cols-2 gap-1.5 border-0 bg-transparent p-0 text-left [font:inherit]"
          onClick={() => setExpanded(true)}
        >
          {rest.map((c) => (
            <span
              key={c.name}
              className="healthchecks-card flex min-w-0 items-center gap-1.5 rounded-md border border-solid border-border/50 bg-foreground/[0.04] px-2 py-1 text-[11px] text-foreground/80"
            >
              <span className={cn("size-1.5 shrink-0 rounded-full", DOT[c.status], c.started && "animate-pulse")} />
              <span className="truncate">{c.name}</span>
            </span>
          ))}
        </button>
      )}
      {expanded && (
        <div className="healthchecks-list flex flex-col gap-1 text-sm">
          {rest.map((c) => (
            <div key={c.name} className="healthchecks-row flex items-center gap-2">
              <span className={cn("size-2 shrink-0 rounded-full", DOT[c.status], c.started && "animate-pulse")} />
              <span className={cn("min-w-0 flex-1 truncate", c.status !== "up" && "text-muted-foreground")}>{c.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(c, now.getTime())}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const healthchecksWidget: WidgetModule = {
  type: "healthchecks",
  name: "Healthchecks",
  icon: "🩺",
  description: "Every Healthchecks.io check at a glance; alerts when one goes down (HEALTHCHECKS_API_KEY in ~/.config/talos/.env)",
  look: "panel",
  defaults: { title: "Healthchecks", w: 260, h: 120, config: { intervalSec: 60 } },
  fields: [{ key: "intervalSec", label: "Refresh every (seconds)", kind: "number", min: 30, max: 3600 }],
  component: HealthchecksWidget,
};
