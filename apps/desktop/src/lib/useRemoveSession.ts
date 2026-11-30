import { useState } from "react";
import type { ImageFile, MaskPoint, Removal } from "./core";
import type { SelectionOwner } from "./useSelectionTool";

type Writes = {
  fillRemovals: (path: string, selections: MaskPoint[][]) => Promise<void>;
  cancelFill: (path: string) => Promise<unknown>;
  deleteRemoval: (path: string, kept: Removal[]) => Promise<void>;
};

export function useRemoveSession(
  loupePhoto: ImageFile | null,
  writes: Writes,
  panelOpen: boolean,
  onOpen: () => void,
) {
  const [openOn, setOpenOn] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, MaskPoint[][]>>({});
  const [filling, setFilling] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  const path = loupePhoto?.path ?? null;
  const open = panelOpen && path !== null && openOn === path;
  if (openOn !== null && !open && filling === null) setOpenOn(null);
  const draft = (path && drafts[path]) || [];
  const busy = filling !== null;

  const setDraft = (next: MaskPoint[][]) => {
    if (!path) return;
    setRefusal(null);
    setDrafts({ ...drafts, [path]: next });
  };
  const latest = draft.at(-1);
  const selecting: SelectionOwner | null =
    open && !busy && loupePhoto?.removals.readable
      ? {
          start: (point) => setDraft([...draft, [point]]),
          refines: latest
            ? {
                id: `draft-${draft.length - 1}`,
                points: latest,
                inverted: false,
                add: (point) =>
                  setDraft([...draft.slice(0, -1), [...latest, point]]),
              }
            : null,
        }
      : null;

  return {
    open,
    draft,
    filling: path !== null && filling === path,
    busy,
    refusal,
    selecting,
    toggle: () => {
      if (!path || busy) return;
      if (!open) onOpen();
      setOpenOn(open ? null : path);
    },
    close: () => {
      if (!busy) setOpenOn(null);
    },
    drop: () => setDraft([]),
    undo: () => {
      if (!open || busy || !latest) return false;
      setDraft(
        latest.length > 1
          ? [...draft.slice(0, -1), latest.slice(0, -1)]
          : draft.slice(0, -1),
      );
      return true;
    },
    fill: () => {
      if (!path || busy || draft.length === 0) return;
      setFilling(path);
      setRefusal(null);
      writes
        .fillRemovals(path, draft)
        .then(
          () => setDrafts((kept) => ({ ...kept, [path]: [] })),
          (error) => setRefusal(String(error)),
        )
        .finally(() => setFilling(null));
    },
    cancel: () => {
      if (filling) void writes.cancelFill(filling).catch(() => {});
    },
    remove: (removal: Removal) => {
      if (!loupePhoto || busy) return;
      writes
        .deleteRemoval(
          loupePhoto.path,
          loupePhoto.removals.list.filter(({ id }) => id !== removal.id),
        )
        .catch((error) => setRefusal(String(error)));
    },
  };
}

export type RemoveSession = ReturnType<typeof useRemoveSession>;
