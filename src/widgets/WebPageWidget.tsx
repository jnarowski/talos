import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { WidgetModule, WidgetProps } from "./types";
import { openExternal } from "../sdk/openExternal";

// A live web page. Sites that forbid being framed get an "Open in browser" card instead of a blank box.
function WebPageWidget({ config }: WidgetProps) {
  const url = String(config.url ?? "");
  const refreshMin = Number(config.refreshMin ?? 0);
  const [embeddable, setEmbeddable] = useState<boolean | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setEmbeddable(null);
    if (!url) return;
    invoke<boolean>("check_embeddable", { url })
      .then(setEmbeddable)
      .catch(() => setEmbeddable(true));
  }, [url]);

  useEffect(() => {
    if (refreshMin <= 0) return;
    const t = setInterval(() => setReloadKey((k) => k + 1), refreshMin * 60_000);
    return () => clearInterval(t);
  }, [refreshMin]);

  if (!url) return <div className="status-msg">No URL set. Right-click → Edit Widget…</div>;
  if (embeddable === null) return <div className="status-msg">Loading…</div>;
  if (!embeddable) {
    return (
      <div className="md-empty">
        <div>{new URL(url).host} doesn't allow being shown inside other apps.</div>
        <div className="md-empty-actions">
          <button onClick={() => openExternal(url).catch(console.error)}>Open in browser</button>
        </div>
      </div>
    );
  }
  return (
    <iframe
      key={reloadKey}
      className="web-frame"
      src={url}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      title={url}
    />
  );
}

export const webPageWidget: WidgetModule = {
  type: "web",
  name: "Web page",
  icon: "🌐",
  description: "Any URL, optionally auto-refreshing",
  look: "panel",
  defaults: { title: "Web page", w: 420, h: 320, config: { url: "https://en.m.wikipedia.org/wiki/Main_Page", refreshMin: 0 } },
  fields: [
    { key: "url", label: "URL", kind: "url", placeholder: "https://…" },
    { key: "refreshMin", label: "Refresh every (minutes)", kind: "number", min: 0, max: 1440, help: "0 = never" },
  ],
  component: WebPageWidget,
};
