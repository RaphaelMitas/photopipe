import { Kbd } from "@photopipe/ui/components/kbd";
import { Segmented } from "@photopipe/ui/components/segmented";
import { type LucideIcon, Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import type { SelectionMode, SelectionTool } from "@/lib/useSelectionTool";

const MODES: {
  mode: SelectionMode;
  label: string;
  key: string;
  icon: LucideIcon;
  hint: string;
}[] = [
  {
    mode: "add",
    label: "Add",
    key: "⇧",
    icon: Plus,
    hint: "Click the photo to add to it",
  },
  {
    mode: "subtract",
    label: "Subtract",
    key: "⌥",
    icon: Minus,
    hint: "Click the photo to take away from it",
  },
];

export function SelectionField({ tool }: { tool: SelectionTool }) {
  if (!tool.owner?.refines) return null;
  const hint = MODES.find(({ mode }) => mode === tool.mode)?.hint;
  return (
    <div data-testid="selection-field" className="my-1 flex flex-col gap-1.5">
      <Segmented
        value={tool.mode}
        testid="selection"
        options={MODES.map(
          ({ mode, label, key, icon: Icon }): [SelectionMode, ReactNode] => [
            mode,
            <span className="flex items-center justify-center gap-1">
              <Icon className="size-3" />
              {label}
              <Kbd className="pointer-coarse:hidden h-4 min-w-4 px-1 text-2xs">
                {key}
              </Kbd>
            </span>,
          ],
        )}
        onChange={tool.arm}
      />
      {hint && <p className="text-2xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
