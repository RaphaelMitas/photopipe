import { Button } from "@photopipe/ui/components/button";
import { cn } from "@photopipe/ui/lib/utils";
import type { ReactNode } from "react";
import { ShortcutTooltip } from "./ShortcutTooltip";

export function Action({
  label,
  testid,
  active,
  outlined = false,
  disabled,
  onClick,
  children,
}: {
  label: string;
  testid: string;
  active?: boolean;
  outlined?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <ShortcutTooltip label={label}>
      <Button
        variant={outlined ? "outline" : "ghost"}
        size="icon"
        data-testid={testid}
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "size-5 pointer-coarse:size-9 text-muted-foreground [&_svg]:size-3 pointer-coarse:[&_svg]:size-4",
          active && "text-primary",
          active && outlined && "border-primary",
        )}
      >
        {children}
      </Button>
    </ShortcutTooltip>
  );
}
