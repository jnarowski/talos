import type { WidgetModule, WidgetProps } from "./types";

// Arbitrary HTML/JS in a sandboxed iframe: scripts run, but no access to the app or its data.
function HtmlWidget({ config }: WidgetProps) {
  return (
    <iframe
      className="html-frame"
      sandbox="allow-scripts"
      srcDoc={String(config.html ?? "")}
      title="html widget"
    />
  );
}

const sampleHtml = `<!doctype html>
<style>body{margin:0;padding:4px 12px;font:13px -apple-system,sans-serif;color:#e8e8ea}</style>
<p>Any HTML/JS works here (sandboxed). Click ⚙ to edit.</p>`;

export const htmlWidget: WidgetModule = {
  type: "html",
  name: "HTML",
  icon: "‹/›",
  description: "Custom HTML/JS in a sandbox",
  look: "panel",
  defaults: { title: "HTML", w: 280, h: 140, config: { html: sampleHtml } },
  fields: [{ key: "html", label: "HTML", kind: "textarea", code: true }],
  component: HtmlWidget,
};
