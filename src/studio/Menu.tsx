import { Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { plainButton, textField } from "./planUi";

/** `under` is the short name of a section, listed beneath its project. */
export type Option = { key: string; name: string; under?: string; on?: boolean; idea?: boolean; danger?: boolean; pick: () => void };

type Props = {
  label: string;
  title?: string;
  className?: string;
  options: Option[];
  /** Adds a search field with this placeholder. */
  find?: string;
  /** Makes the field take a new value instead of searching: the option for what was typed, or null if it can't be read. */
  typed?: (text: string) => Option | null;
  /** Lets you pick several. */
  keepOpen?: boolean;
  /** Goes under the list. */
  footer?: (close: () => void) => ReactNode;
  width?: number;
  children: ReactNode;
};

/** A button with a list under it. */
export function Menu({ label, title = label, className, options, find, typed, keepOpen, footer, width = 288, children }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  /** How far left of the button it opens, to stay inside its pane. */
  const [shift, setShift] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const text = query.trim().toLowerCase();
  const startsWith = (o: Option) => Number(o.name.toLowerCase().startsWith(text));
  const matches = options.filter((o) => o.name.toLowerCase().includes(text));
  const own = text ? typed?.(text) : null;
  const shown = !text ? options : typed ? (own ? [own] : []) : matches.sort((a, b) => startsWith(b) - startsWith(a));
  useEffect(() => {
    if (!open) return;
    if (!find) list.current?.focus();
    list.current?.scrollIntoView?.({ block: "nearest" });
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open, find]);
  useEffect(() => {
    if (open) list.current?.querySelector("[data-at=true]")?.scrollIntoView?.({ block: "nearest" });
  }, [open, at]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const pick = (o: Option) => {
    if (!keepOpen) close();
    o.pick();
  };
  return (
    <div
      ref={box}
      className="relative inline-flex max-w-full"
      // The row it sits in may open on a click.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (!open) return;
        // These keys also mean something to the list and the Studio.
        e.stopPropagation();
        const inFooter = (e.target as HTMLElement).closest("[data-footer]");
        if (e.key === "Escape") close();
        // The footer has buttons of its own.
        else if (inFooter || (footer && e.key === "Tab")) return;
        else if (e.key === "ArrowDown") setAt(Math.min(at + 1, shown.length - 1));
        else if (e.key === "ArrowUp") setAt(Math.max(at - 1, 0));
        else if (e.key === "Enter" && shown[at]) pick(shown[at]);
        else if (e.key === "Tab") return setOpen(false);
        else return;
        e.preventDefault();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        className={cn(plainButton, className)}
        onClick={() => {
          setQuery("");
          setAt(Math.max(0, options.findIndex((o) => o.on)));
          const pane = box.current?.closest("[data-pane]")?.getBoundingClientRect();
          if (pane) setShift(Math.min(0, pane.right - 16 - width - box.current!.getBoundingClientRect().left));
          setOpen((o) => !o);
        }}
      >
        {children}
      </button>
      {open && (
        <div ref={list} role="listbox" aria-label={label} tabIndex={-1} style={{ left: shift, width }} className="tidy-menu absolute top-full z-20 mt-1.5 box-border rounded-lg border border-solid border-white/10 bg-[#22211d] p-1.5 shadow-xl outline-none">
          {find && (
            <input
              autoFocus
              aria-label={find}
              placeholder={find}
              className={cn(textField, "mb-1 w-full")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setAt(0);
              }}
            />
          )}
          <div className="max-h-96 overflow-y-auto">
            {shown.map((o, i) => (
              <button
                key={o.key}
                type="button"
                role="option"
                aria-selected={o.on ?? false}
                data-at={i === at}
                tabIndex={-1}
                className={cn(plainButton, "flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] text-[#c9c6be]", i === at && "bg-white/[0.08]", o.on && "text-[#e8d3a4]", o.danger && "text-[#ec8678]")}
                onMouseEnter={() => setAt(i)}
                onClick={() => pick(o)}
              >
                {o.idea && <Sparkles aria-label="Claude’s suggestion" className="size-3 shrink-0 text-[#c9a45c]" />}
                <span title={o.name} className={cn("truncate", !text && o.under && "pl-3.5 text-[#a09e97]")}>{text ? o.name : (o.under ?? o.name)}</span>
                {o.on && <span className="ml-auto text-[#c9a45c]">✓</span>}
              </button>
            ))}
            {!shown.length && <p className="m-0 px-2.5 py-1.5 text-[#807e77]">{typed ? "Try 45m, 1h 15m or 2.5h." : "Nothing matches."}</p>}
          </div>
          {footer && (
            <div data-footer className="mt-1.5 border-0 border-t border-solid border-white/10 pt-1.5">
              {footer(close)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
