import { useEffect, useState } from "react";
import type { WidgetModule, WidgetProps } from "./types";

const cityOf = (tz: string) => tz.split("/").pop()!.replace(/_/g, " ");

function ClockWidget({ config }: WidgetProps) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const zones = (config.zones as string[] | undefined) ?? [];
  const h12 = config.format !== "24h";
  const fmt = (tz?: string) => {
    try {
      return now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: h12, timeZone: tz });
    } catch {
      return "invalid zone";
    }
  };
  const [time, period] = fmt().split(/\s/);
  return (
    <div className="clock">
      <div className="clock-main">
        {time}
        {period && <span className="clock-period">{period}</span>}
      </div>
      <div className="clock-date">
        {now.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" })}
      </div>
      {zones.map((tz) => (
        <div key={tz} className="clock-zone">
          <span>{cityOf(tz)}</span>
          <span>{fmt(tz)}</span>
        </div>
      ))}
    </div>
  );
}

export const clockWidget: WidgetModule = {
  type: "clock",
  name: "Clock",
  icon: "🕒",
  description: "Local time with optional extra time zones",
  look: "panel",
  defaults: { title: "Clock", w: 220, h: 140, config: { zones: [], format: "12h" } },
  fields: [
    {
      key: "zones",
      label: "Extra time zones",
      kind: "lines",
      placeholder: "Europe/London\nAmerica/New_York",
      help: "One IANA time zone per line",
    },
    {
      key: "format",
      label: "Format",
      kind: "select",
      options: [
        { value: "12h", label: "12-hour" },
        { value: "24h", label: "24-hour" },
      ],
    },
  ],
  component: ClockWidget,
};
