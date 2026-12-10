import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { WidgetModule, WidgetProps } from "./types";

type Bounds = { x: number; y: number; w: number; h: number };

const boundsOf = (el: HTMLElement): Bounds => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
};
const same = (a: Bounds | null, b: Bounds) => !!a && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// SPIKE: a native child webview (not an iframe) kept glued to this widget's body rect, so pages
// that forbid framing — claude.ai artifacts — still load. The native view sits above all React UI.
function ArtifactWidget({ config }: WidgetProps) {
  const url = String(config.url ?? "");
  const hostRef = useRef<HTMLDivElement>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || !url) return;
    let last: Bounds | null = boundsOf(el);
    let raf = 0;
    let open = false;
    setError(null);
    invoke("embed_open", { id, url, bounds: last })
      .then(() => {
        open = true;
        // Follow drags/resizes: the frame moves via CSS, which no observer reports, so poll per frame.
        const tick = () => {
          const b = boundsOf(el);
          if (!same(last, b)) {
            last = b;
            invoke("embed_set_bounds", { id, bounds: b }).catch(() => {});
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      })
      .catch((e) => setError(String(e)));
    return () => {
      cancelAnimationFrame(raf);
      if (open) invoke("embed_close", { id }).catch(() => {});
    };
  }, [id, url]);

  if (!url) return <div className="status-msg">No URL set. Right-click → Edit Widget…</div>;
  return (
    <div ref={hostRef} className="embed-host">
      {error && <div className="status-msg">{error}</div>}
    </div>
  );
}

export const artifactWidget: WidgetModule = {
  type: "artifact",
  name: "Claude artifact",
  icon: "✳︎",
  description: "A claude.ai artifact (native webview; sign in once inside it)",
  look: "panel",
  defaults: { title: "Artifact", w: 480, h: 360, config: { url: "https://claude.ai/login" } },
  fields: [{ key: "url", label: "Artifact URL", kind: "url", placeholder: "https://claude.ai/artifact/…" }],
  component: ArtifactWidget,
};
