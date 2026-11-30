import { useState } from "react";
import {
  type Edit,
  type ImageFile,
  identityAdjust,
  type LocalAdjust,
  type Mask,
  type MaskShape,
} from "./core";
import type { SelectionOwner } from "./useSelectionTool";

type Stored = {
  path: string;
  target: string | null;
  creating: boolean;
  chip: MaskShape | null;
  row: string | null;
  flash: string | null;
};

export function useMaskSession(
  loupePhoto: ImageFile | null,
  edit: Edit,
  changeEdit: (image: ImageFile, edit: Edit) => void,
  panelOpen: boolean,
  onOpen: () => void,
) {
  const [stored, setStored] = useState<Stored | null>(null);
  const [overlay, setOverlay] = useState(false);
  const current =
    panelOpen && stored?.path === loupePhoto?.path ? stored : null;
  if (stored && !current) setStored(null);

  const byId = (id: string | null | undefined) =>
    edit.masks.find((mask) => mask.id === id) ?? null;
  const target = byId(current?.target);
  const creating = current?.creating ?? false;
  const flash = current?.flash ?? null;

  const patch = (change: Partial<Stored>) => {
    if (!loupePhoto) return;
    setStored({
      target: null,
      creating: false,
      chip: null,
      row: null,
      flash: null,
      ...current,
      path: loupePhoto.path,
      ...change,
    });
  };
  const write = (masks: Mask[]) => {
    if (loupePhoto) changeEdit(loupePhoto, { ...edit, masks });
  };
  const change = (id: string, partial: Partial<Mask>) =>
    write(
      edit.masks.map((mask) =>
        mask.id === id ? { ...mask, ...partial } : mask,
      ),
    );

  const append = (shape: MaskShape) => {
    const id = crypto.randomUUID().slice(0, 8);
    write([
      ...edit.masks,
      { ...shape, id, hidden: false, adjust: identityAdjust },
    ]);
    return id;
  };

  const refined = target?.source === "click" ? target : null;
  const selecting: SelectionOwner | null =
    creating || refined
      ? {
          start: creating
            ? (point) => {
                const id = append({
                  source: "click",
                  inverted: false,
                  points: [point],
                });
                patch({ target: id, flash: id });
              }
            : null,
          refines: refined && {
            id: refined.id,
            points: refined.points,
            inverted: refined.inverted,
            add: (point) => {
              change(refined.id, { points: [...refined.points, point] });
              patch({ flash: refined.id });
            },
          },
        }
      : null;

  const held: MaskShape | null =
    (creating ? current?.chip : null) ??
    byId(current?.row) ??
    (overlay ? target : null);

  return {
    target,
    creating,
    selecting,
    shown: held ?? byId(flash),
    fading: held === null,
    toggleField: () => {
      if (!creating) onOpen();
      patch({ creating: !creating, chip: null });
    },
    cancel: () => patch({ creating: false, chip: null }),
    hoverChip: (chip: MaskShape | null) => patch({ chip, flash: null }),
    hoverRow: (row: string | null) => patch({ row, flash: null }),
    add: (shape: MaskShape) => {
      const id = append(shape);
      patch({ target: id, creating: false, chip: null, flash: id });
    },
    select: (id: string | null) => {
      if (id !== null) onOpen();
      patch({ target: id, creating: false, chip: null, flash: id });
    },
    toggleHidden: (mask: Mask) => change(mask.id, { hidden: !mask.hidden }),
    invert: (mask: Mask) => {
      change(mask.id, { inverted: !mask.inverted });
      patch({ flash: mask.id });
    },
    remove: (mask: Mask) => {
      write(edit.masks.filter((entry) => entry.id !== mask.id));
      patch({ row: null });
    },
    adjust: (partial: Partial<LocalAdjust>) => {
      if (target)
        change(target.id, { adjust: { ...target.adjust, ...partial } });
    },
    toggleOverlay: () => {
      setOverlay((on) => !on);
      patch({ flash: null });
    },
    endFlash: () => patch({ flash: null }),
  };
}

export type MaskSession = ReturnType<typeof useMaskSession>;
