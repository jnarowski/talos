import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Without a CSS reset, a plain button needs its browser styles taken off. */
export const plainButton =
  "cursor-pointer appearance-none border-0 bg-transparent p-0 text-left text-inherit [font-family:inherit] [font-size:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9a45c]";
/** A gold text action. It keeps the line height of the text beside it, so both sit on one baseline. */
export const linkButton = cn(plainButton, "shrink-0 font-semibold text-[#c9a45c] [line-height:inherit] hover:underline");
/** On a shadcn Button: takes off the browser styles and matches the screen's text size. */
export const barButton = "cursor-pointer appearance-none border-0 text-[13px] leading-normal [font-family:inherit]";
/** A secondary action: the same size as the button beside it, without a fill. */
export const quietButton = `${barButton} bg-transparent text-[#a09e97] hover:bg-white/[0.06] hover:text-[#f4f2ec]`;
export const textField =
  "box-border appearance-none rounded-md border border-solid border-white/10 bg-[#111110] px-2.5 py-1.5 text-[13px] text-[#eeece6] outline-none [color-scheme:dark] [font-family:inherit] placeholder:text-[#807e77] focus:border-[#c9a45c]/60";

export function IconButton({ label, className, onClick, children }: { label: string; className?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(plainButton, "inline-flex size-6 shrink-0 items-center justify-center rounded text-[#a09e97] hover:bg-white/10 hover:text-[#f4f2ec] [&_svg]:size-3.5", className)}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}
