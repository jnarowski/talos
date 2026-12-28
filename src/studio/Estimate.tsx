import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Menu } from "./Menu";
import { duration, parseDuration, plainTitle } from "./weekPlan";

const PRESETS = [15, 30, 45, 60, 90, 120];

type Props = {
  title: string;
  minutes: number | null;
  guessed: boolean;
  className?: string;
  /** Shows a down arrow, for a form. */
  arrow?: boolean;
  onChange: (minutes: number) => void;
};

/** A task's time estimate: pick a usual length, or type one like "45", "1.5h" or "1h 30m". */
export function Estimate({ title, minutes, guessed, className, arrow, onChange }: Props) {
  const option = (m: number) => ({ key: String(m), name: duration(m), on: m === minutes, idea: guessed && m === minutes, pick: () => onChange(m) });
  const lengths = minutes === null || PRESETS.includes(minutes) ? PRESETS : [...PRESETS, minutes].sort((a, b) => a - b);
  return (
    <Menu
      label={`Time for ${plainTitle(title)}`}
      title={guessed ? "Claude’s estimate. Click to confirm or change it." : "Click to change the time"}
      className={cn("inline-flex items-center gap-1.5 rounded px-1 whitespace-nowrap tabular-nums hover:bg-white/10", minutes === null && "text-[#807e77]", className)}
      options={lengths.map(option)}
      find="Type a time, like 45m"
      typed={(text) => {
        const m = parseDuration(text);
        return m === null ? null : option(m);
      }}
      width={208}
    >
      {minutes === null ? "+ time" : `${guessed ? "~" : ""}${duration(minutes)}`}
      {arrow && <ChevronDown className="size-3.5 text-[#807e77]" />}
    </Menu>
  );
}
