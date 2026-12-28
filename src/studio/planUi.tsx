import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Without a CSS reset, a plain button needs its browser styles taken off. */
export const plainButton =
  "cursor-pointer appearance-none border-0 bg-transparent p-0 text-left text-inherit [font-family:inherit] [font-size:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9a45c]";

const TONES = {
  main: "border-[#c9a45c] text-[#c9a45c] enabled:hover:bg-[#c9a45c] enabled:hover:text-[#111110]",
  plain: "border-white/20 enabled:hover:bg-white/[0.08]",
  quiet: "border-transparent px-1.5 text-[#a09e97] enabled:hover:text-[#f4f2ec]",
};

/** A small button on the Plan screen, with the key that does the same. */
export function ActButton({ tone = "plain", hotkey, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONES; hotkey?: string }) {
  return (
    <button
      type="button"
      className={cn(plainButton, "shrink-0 rounded-md border border-solid px-2.5 py-1.5 text-xs leading-none whitespace-nowrap disabled:cursor-default disabled:opacity-40", TONES[tone], className)}
      {...props}
    >
      {children}
      {hotkey && <kbd aria-hidden className="ml-1.5 text-[10px] opacity-60 [font-family:inherit]">{hotkey}</kbd>}
    </button>
  );
}
