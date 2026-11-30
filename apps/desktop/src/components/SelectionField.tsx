import { Kbd } from "@photopipe/ui/components/kbd";
import { cn } from "@photopipe/ui/lib/utils";
import { type LucideIcon, Minus, Plus } from "lucide-react";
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
  return (
    <div data-testid="selection-field" className="mt-1 flex flex-col gap-1.5">
      <div className="flex gap-1">
        {MODES.map(({ mode, label, key, icon: Icon }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={tool.mode === mode}
            data-testid={`selection-${mode}`}
            onClick={() => tool.arm(mode)}
            className={cn(
              "flex flex-1 items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 pointer-coarse:h-10 pointer-coarse:px-3 text-muted-foreground text-xs hover:text-foreground",
              tool.mode === mode &&
                "border-primary bg-primary/10 text-foreground",
            )}
          >
            <Icon className="size-3" />
            {label}
            <Kbd className="pointer-coarse:hidden ml-auto h-4 min-w-4 px-1 text-2xs">
              {key}
            </Kbd>
          </button>
        ))}
      </div>
      {MODES.filter(({ mode }) => mode === tool.mode).map(({ mode, hint }) => (
        <p key={mode} className="text-2xs text-muted-foreground">
          {hint}
        </p>
      ))}
    </div>
  );
}
