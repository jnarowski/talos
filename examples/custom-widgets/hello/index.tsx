// A minimal personal widget. To try it: cp -R examples/custom-widgets/hello custom-widgets/hello
// then restart `pnpm app` (or run `pnpm release`), raise the widgets and add "Hello" from the gallery.
import { useEffect } from "react";
import { type WidgetModule, type WidgetProps, readConfigFile, useSource } from "@talos/sdk";

// Polled data: the current quarter's name from ~/.config/talos/quarterly-focus.json.
const loadQuarter = async () => {
  const file = await readConfigFile("quarterly-focus.json");
  return file ? (JSON.parse(file.content).quarter?.name as string | undefined) ?? null : null;
};

function Hello({ config, setAttention }: WidgetProps) {
  const name = (config.name as string) || "there";
  const { data: quarter, error } = useSource(loadQuarter, { intervalSec: 300, key: "hello-quarter" });

  // Tint the frame and show a menu-bar alert when there's no plan yet.
  useEffect(() => setAttention(quarter === null ? "warn" : "ok", "No quarterly-focus.json yet: run /setup"), [quarter, setAttention]);

  return (
    <div className="flex h-full flex-col justify-center gap-1 p-3">
      <div className="text-lg font-semibold text-foreground">Hello, {name}!</div>
      <div className="text-sm text-muted-foreground">{error ? `Couldn't read the plan: ${error}` : quarter ? `You're in ${quarter}.` : "No plan yet."}</div>
    </div>
  );
}

const hello: WidgetModule = {
  type: "hello",
  name: "Hello",
  icon: "👋",
  description: "An example personal widget: a setting, polled data and attention",
  look: "panel",
  defaults: { title: "Hello", w: 240, h: 120, config: { name: "" } },
  fields: [{ key: "name", label: "Your name", kind: "text", placeholder: "Alex" }],
  component: Hello,
};

export default hello;
