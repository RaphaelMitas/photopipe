import { useState } from "react";
import type { MaskPoint } from "./core";

export type SelectionMode = "add" | "subtract";

export type SelectionOwner = {
  start: ((point: MaskPoint) => void) | null;
  refines: {
    id: string;
    points: MaskPoint[];
    inverted: boolean;
    add: (point: MaskPoint) => void;
  } | null;
};

export function useSelectionTool(owner: SelectionOwner | null) {
  const [armed, setArmed] = useState<{
    id: string;
    mode: SelectionMode;
  } | null>(null);
  const refinable = owner?.refines?.id ?? null;
  if (armed && armed.id !== refinable) setArmed(null);
  const mode = armed && armed.id === refinable ? armed.mode : null;

  return {
    owner,
    mode,
    arm: (next: SelectionMode | null) =>
      setArmed(
        refinable === null || next === null || next === mode
          ? null
          : { id: refinable, mode: next },
      ),
  };
}

export type SelectionTool = ReturnType<typeof useSelectionTool>;
