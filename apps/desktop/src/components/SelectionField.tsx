import { cn } from "@photopipe/ui/lib/utils";
import { type LucideIcon, Minus, Plus } from "lucide-react";
import type { SelectionMode, SelectionTool } from "@/lib/useSelectionTool";
import { Action } from "./Action";

const MODES: { mode: SelectionMode; label: string; icon: LucideIcon }[] = [
  { mode: "add", label: "Add to it with clicks, or hold ⇧", icon: Plus },
  {
    mode: "subtract",
    label: "Take away from it with clicks, or hold ⌥",
    icon: Minus,
  },
];

export function SelectionField({
  tool,
  className,
}: {
  tool: SelectionTool;
  className?: string;
}) {
  if (!tool.owner?.refines) return null;
  return (
    <span
      data-testid="selection-field"
      className={cn("flex shrink-0 gap-1", className)}
    >
      {MODES.map(({ mode, label, icon: Icon }) => (
        <Action
          key={mode}
          label={label}
          testid={`selection-${mode}`}
          active={tool.mode === mode}
          outlined
          onClick={() => tool.arm(mode)}
        >
          <Icon />
        </Action>
      ))}
    </span>
  );
}
