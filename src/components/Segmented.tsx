import { Tabs } from "radix-ui";

/**
 * Quiet text-only tabs: unstyled Radix tabs (arrow keys move between options) under the original
 * `.agenda-segmented` CSS, so the look stays pixel-identical. Picking one calls onPick; the caller owns the value.
 */
export function Segmented({ options, active, onPick }: { options: [string, string][]; active?: string; onPick: (key: string) => void }) {
  return (
    <Tabs.Root value={active} onValueChange={onPick} className="contents">
      <Tabs.List className="agenda-segmented">
        {options.map(([key, label]) => (
          <Tabs.Trigger key={key} value={key}>
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}
