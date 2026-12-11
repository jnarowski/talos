import { useEffect } from "react";
import { httpJson } from "../sdk/http";
import { useSource } from "../sdk/useSource";
import type { Attention, WidgetModule, WidgetProps } from "./types";

type Summary = {
  status: { indicator: "none" | "minor" | "major" | "critical"; description: string };
  components: { id: string; name: string; status: string; group: boolean }[];
};

const ATTENTION: Record<Summary["status"]["indicator"], Attention> = {
  none: "ok",
  minor: "warn",
  major: "alert",
  critical: "alert",
};

// Reference data widget: polls an Atlassian Statuspage summary via useSource (interval, backoff,
// pause-when-hidden, freshness) and raises attention on incidents.
function StatusWidget({ config, setAttention }: WidgetProps) {
  const url = String(config.url ?? "");
  const intervalSec = Math.max(10, Number(config.intervalSec ?? 60));
  const { data, error } = useSource<Summary>(
    () => httpJson<Summary>(url),
    { intervalSec, key: url },
  );

  useEffect(() => {
    if (data) setAttention(ATTENTION[data.status.indicator], data.status.description);
    else if (error) setAttention("warn", "Status check failed");
  }, [data, error, setAttention]);

  if (error && !data) return <div className="status-msg">⚠︎ {error}</div>;
  if (!data) return <div className="status-msg">Loading…</div>;
  const degraded = data.components.filter((c) => !c.group && c.status !== "operational");
  return (
    <div className="status">
      <div className="status-headline">
        <span className={`status-dot ${data.status.indicator}`} />
        {data.status.description}
      </div>
      {degraded.map((c) => (
        <div key={c.id} className="status-row">
          <span>{c.name}</span>
          <span>{c.status.replace(/_/g, " ")}</span>
        </div>
      ))}
    </div>
  );
}

export const statusWidget: WidgetModule = {
  type: "status",
  name: "Status page",
  icon: "📡",
  description: "Live status from any Atlassian Statuspage (GitHub, OpenAI, Vercel…)",
  look: "panel",
  defaults: {
    title: "GitHub status",
    w: 280,
    h: 160,
    config: { url: "https://www.githubstatus.com/api/v2/summary.json", intervalSec: 60 },
  },
  fields: [
    {
      key: "url",
      label: "Summary URL",
      kind: "url",
      placeholder: "https://www.githubstatus.com/api/v2/summary.json",
      help: "Any Statuspage /api/v2/summary.json",
    },
    { key: "intervalSec", label: "Refresh every (seconds)", kind: "number", min: 10, max: 3600 },
  ],
  component: StatusWidget,
};
