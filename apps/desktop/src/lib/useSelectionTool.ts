import { useState } from "react";
import type { MaskPoint } from "./core";

export type SelectionMode = "add" | "subtract";

export type SelectionOwner = {
  id: string;
  key: string;
  refines: { points: MaskPoint[]; inverted: boolean } | null;
  starts: boolean;
  start: (point: MaskPoint) => void;
  refine: (point: MaskPoint) => void;
};

export function useSelectionTool(owner: SelectionOwner | null) {
  const [armed, setArmed] = useState<{
    id: string;
    mode: SelectionMode;
  } | null>(null);
  const refinable = owner?.refines ? owner.id : null;
  if (armed && armed.id !== refinable) setArmed(null);
  const mode = armed && armed.id === refinable ? armed.mode : null;

  return {
    owner,
    mode,
    arm: (next: SelectionMode) => {
      if (refinable !== null)
        setArmed(mode === next ? null : { id: refinable, mode: next });
    },
  };
}

export type SelectionTool = ReturnType<typeof useSelectionTool>;
