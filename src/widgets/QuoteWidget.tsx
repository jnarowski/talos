import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { QUOTE_LINES, parseQuotes, pickDaily, rotationStep, type Rotation } from "./quotes";
import type { WidgetModule, WidgetProps } from "./types";

const MIN_FONT = 13;
const MAX_FONT = 72;

/** Set the largest font size at which `text` still fits inside `box`. */
function fit(box: HTMLElement, text: HTMLElement) {
  let lo = MIN_FONT;
  let hi = MAX_FONT;
  while (hi - lo > 0.5) {
    const size = (lo + hi) / 2;
    text.style.fontSize = `${size}px`;
    const fits = text.offsetHeight <= box.clientHeight && text.scrollWidth <= box.clientWidth;
    if (fits) lo = size;
    else hi = size;
  }
  text.style.fontSize = `${lo}px`;
}

function QuoteWidget({ config, setConfig }: WidgetProps) {
  const rotation: Rotation = config.rotate === "hourly" ? "hourly" : "daily";
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Skips are saved, so the chosen quote survives restarts and the daily rotation carries on from it.
  const skip = Number(config.skip ?? 0);
  const step = rotationStep(now, rotation) + skip;
  const { quote, landscape } = pickDaily(step, parseQuotes(config.quotes));

  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const refit = () => fit(box.current!, text.current!);
    refit();
    const observer = new ResizeObserver(refit);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [step, quote.text]);

  const style = { "--landscape": `url("${landscape}")` } as CSSProperties;
  return (
    // Keyed by step so the fade replays whenever the quote and landscape change.
    <figure key={step} className="quote" style={style}>
      <div ref={box} className="quote-box">
        <p ref={text} className="quote-text">{quote.text}</p>
      </div>
      <div className="quote-foot">
        <figcaption className="quote-author">{quote.author}</figcaption>
        <button className="quote-next" title="Next quote" aria-label="Next quote" onClick={() => setConfig({ skip: skip + 1 })}>
          ↻
        </button>
      </div>
    </figure>
  );
}

export const quoteWidget: WidgetModule = {
  type: "quote",
  name: "Quote",
  icon: "❝",
  description: "A zen, stoic or mindful quote from a list you can edit, over a new landscape each day",
  look: "panel",
  dragAnywhere: true,
  defaults: { title: "Quote", w: 360, h: 220, config: { rotate: "daily" } },
  fields: [
    {
      key: "rotate",
      label: "New quote",
      kind: "select",
      options: [
        { value: "daily", label: "Every day" },
        { value: "hourly", label: "Every hour" },
      ],
    },
    {
      key: "quotes",
      label: "Quotes",
      kind: "lines",
      seed: QUOTE_LINES,
      rows: 12,
      help: "One per line, as: Quote — Author",
    },
  ],
  component: QuoteWidget,
};
