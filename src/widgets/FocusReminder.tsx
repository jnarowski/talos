import { emit } from "@tauri-apps/api/event";
import { useEffect, useId, useLayoutEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { subscribe } from "../sdk/events";
import { setOverlayRect } from "../sdk/overlays";
import { QUOTES } from "./quotes";

const SHOW_MS = 8000;
/** Sent by whichever display's overlay is dismissed, so every display's closes with it. */
const DISMISS = "focus-reminder-dismiss";

/** `at` is shared by every display's window, so they all pick the same quote. */
type Reminder = { apps: string[]; message: string; at: number };

const quoteFor = (at: number) => QUOTES[Math.floor(at / 1000) % QUOTES.length];

/** Covers the screen when focus mode closes an app. Lives in the top layer so it floats above other apps. */
export function FocusReminder() {
  const id = useId();
  const [reminder, setReminder] = useState<Reminder | null>(null);

  useEffect(() => subscribe<Reminder>("focus-reminder", setReminder), []);
  useEffect(() => subscribe(DISMISS, () => setReminder(null)), []);

  useEffect(() => {
    if (!reminder) return;
    const timer = setTimeout(() => setReminder(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [reminder]);

  // The canvas clicks through everywhere else, so claim the whole window while showing.
  useLayoutEffect(() => {
    setOverlayRect(id, reminder ? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight } : null);
  }, [reminder, id]);
  useLayoutEffect(() => () => setOverlayRect(id, null), [id]);

  if (!reminder) return null;
  const dismiss = () => {
    setReminder(null);
    emit(DISMISS).catch((e) => console.error("focus reminder dismiss failed", e));
  };
  const quote = quoteFor(reminder.at);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Focus mode"
      onClick={dismiss}
      className="focus-reminder fixed inset-0 z-[1001] flex animate-[focus-reminder-in_0.35s_ease-out] items-center justify-center bg-background/[0.97] bg-[radial-gradient(ellipse_at_center,color-mix(in_srgb,var(--primary)_10%,transparent),transparent_60%)] px-6 text-center text-foreground motion-reduce:animate-none"
    >
      <div className="flex max-w-xl flex-col items-center" onClick={(e) => e.stopPropagation()}>
        <div className="text-[11px] tracking-[0.3em] text-primary uppercase">Focus mode</div>
        <div className="mt-3 text-sm text-muted-foreground">
          {reminder.apps.join(", ")} closed · {reminder.message}
        </div>
        <div className="my-10 h-px w-16 bg-primary/40" />
        <blockquote className="m-0 font-serif text-3xl leading-snug font-light text-balance">
          {quote.text}
          <footer className="mt-5 font-sans text-sm text-muted-foreground">— {quote.author}</footer>
        </blockquote>
        <Button variant="outline" onClick={dismiss} className="mt-12 rounded-full px-6 text-muted-foreground hover:text-foreground">
          Back to focus
        </Button>
      </div>
    </div>
  );
}
