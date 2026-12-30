import { ChevronDown, CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { ago } from "../sdk/schedule";
import { useSource } from "../sdk/useSource";
import { type Check, type CheckStatus, compactHeadline, fetchChecks, fit, headline, problemDetail, sortChecks, summarize, until } from "./healthchecks";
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

/** "2h ago · next in 5h" for a healthy check, or just "2h ago" when `short`. */
function when(c: Check, now: number, short: boolean): string {
  if (c.started) return "running";
  if (c.status === "paused") return "paused";
  const parts = [];
  if (c.last_ping) parts.push(ago(now - Date.parse(c.last_ping)));
  if (c.next_ping && !(short && parts.length)) parts.push(`next ${until(Date.parse(c.next_ping) - now)}`);
  return parts.join(" · ") || "never pinged";
}

const isProblem = (s: CheckStatus) => s === "down" || s === "grace";

function HealthchecksWidget({ config, setAttention }: WidgetProps) {
  const intervalSec = Math.max(30, Number(config.intervalSec ?? 60));
  const { data, error } = useSource(fetchChecks, { intervalSec, key: "healthchecks" });
  const [expandWanted, setExpanded] = useState(false);
  // The body's size, which decides how much shows. Roomy until measured.
  const [size, setSize] = useState({ w: 1000, h: 1000 });
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    if (!el) return;
    const read = () => el.clientWidth && setSize({ w: el.clientWidth, h: el.clientHeight });
    read();
    observer.current = new ResizeObserver(read);
    observer.current.observe(el);
  }, []);

  useEffect(() => {
    if (data) {
      const s = summarize(data);
      setAttention(s.attention, s.message);
    } else if (error) setAttention("warn", "Healthchecks fetch failed");
  }, [data, error]);

  if (error && !data) return <div className="px-(--pad) text-sm text-muted-foreground">⚠︎ {error}</div>;
  if (!data) return <div className="px-(--pad) text-sm text-muted-foreground">Loading…</div>;

  const now = new Date();
  const { attention } = summarize(data);
  const { Icon, text } = HEAD[attention];
  const checks = sortChecks(data);
  const problems = checks.filter((c) => isProblem(c.status));
  const rest = checks.filter((c) => !isProblem(c.status));
  const upCount = rest.filter((c) => c.status === "up").length;

  const shape = fit(size.w, size.h, problems.length, rest.length);
  const canExpand = !shape.compact && size.h >= 100;
  const expanded = expandWanted && canExpand;
  const narrow = size.w < 240;
  const title = shape.compact ? compactHeadline(data) : headline(data, size.w < 200);

  const dots = (
    <span className="flex flex-wrap gap-1.5">
      {rest.map((c) => (
        <span key={c.name} title={c.name} className={cn("healthchecks-dot size-2 shrink-0 rounded-full", DOT[c.status], c.started && "animate-pulse")} />
      ))}
    </span>
  );

  return (
    <div ref={measure} className="healthchecks min-h-0 flex-1 overflow-auto">
      <div className={cn("box-border flex flex-col gap-3 px-(--pad)", shape.compact ? "h-full justify-center pb-2" : "pt-0.5 pb-3 [.widget:not(:has(.widget-bar))_&]:pt-3")}>
        <div className="flex items-center gap-2">
          <div className={cn("healthchecks-summary flex min-w-0 flex-1 items-center font-medium", narrow ? "gap-1.5 text-[13px]" : "gap-2 text-base", text)}>
            <Icon className={cn("shrink-0", narrow ? "size-4" : "size-5")} />
            <span className="truncate" title={title}>
              {title}
            </span>
          </div>
          {/* Beside the headline only when it has room to spare. */}
          {shape.compact && size.w >= 220 + rest.length * 14 && <div className="shrink-0">{dots}</div>}
          {rest.length > 0 && canExpand && (
            <button
              type="button"
              className="healthchecks-toggle flex shrink-0 cursor-pointer appearance-none items-center gap-1 border-0 bg-transparent p-0 text-xs text-muted-foreground [font-family:inherit] hover:text-foreground"
              aria-label={expanded ? "Show less" : "Show details"}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {problems.length > 0 && !narrow && `${upCount} up`}
              <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
            </button>
          )}
        </div>
        {!shape.compact &&
          problems.map((c) => (
            <div key={c.name} className="healthchecks-problem flex flex-col gap-0.5 text-sm" title={problemDetail(c, now)}>
              <div className="flex items-center gap-2">
                <span className={cn("size-2 shrink-0 rounded-full", DOT[c.status])} />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className={cn("shrink-0 text-xs", c.status === "down" ? "text-destructive" : "text-warning")}>
                  {c.status === "down" ? "Down" : "Late"}
                </span>
              </div>
              {shape.detail && <div className="truncate pl-4 text-xs text-muted-foreground">{problemDetail(c, now)}</div>}
            </div>
          ))}
        {rest.length > 0 && !expanded && shape.rest === "dots" && dots}
        {rest.length > 0 && !expanded && (shape.rest === "cards" || shape.rest === "names") && (
          <button
            type="button"
            className={cn("healthchecks-cards grid cursor-pointer appearance-none gap-x-1.5 border-0 bg-transparent p-0 text-left [font:inherit]", shape.rest === "cards" && "gap-y-1.5")}
            style={{ gridTemplateColumns: `repeat(${shape.columns}, minmax(0, 1fr))` }}
            onClick={() => setExpanded(true)}
          >
            {rest.map((c) => (
              <span
                key={c.name}
                className={cn(
                  "healthchecks-card flex min-w-0 items-center gap-1.5 text-[11px] text-foreground/80",
                  shape.rest === "cards" ? "rounded-md border border-solid border-border/50 bg-foreground/[0.04] px-2 py-1" : "h-[18px]",
                )}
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
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{when(c, now.getTime(), narrow)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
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
