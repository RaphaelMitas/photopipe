import { useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ClipboardPaste,
  Eraser,
  FlagOff,
  type LucideIcon,
  Star,
  X,
} from "lucide-react";
import { useCallback, useMemo } from "react";
import {
  type Edit,
  editKey,
  type Flag,
  type ImageFile,
  type MaskPoint,
  type Removal,
} from "./core";
import { describeEdit } from "./describeEdit";
import { historyChannel } from "./history";
import {
  type BatchResult,
  cachedImage,
  currentEdits,
  usePasteEdits,
  useRemovalWrites,
  useSetEdit,
  useSetFlag,
  useSetFlags,
  useSetRating,
  useSetRatings,
} from "./queries";
import type { Stack } from "./stacks";

const landed = (batch: Promise<BatchResult>) =>
  batch.then((result) => {
    if (result.written === 0 && result.failed.length > 0) {
      throw new Error("nothing written");
    }
  });

const PASTED = { icon: ClipboardPaste, label: "Paste settings" };

const ratingDetail = (rating: number) =>
  rating === 0 ? "cleared" : "★".repeat(rating);

type Judgment<V> = {
  of: (image: ImageFile) => V;
  describe: (value: V) => { icon: LucideIcon; label: string; detail: string };
};

const RATING: Judgment<number> = {
  of: (image) => image.rating,
  describe: (rating) => ({
    icon: Star,
    label: "Rating",
    detail: ratingDetail(rating),
  }),
};

const FLAG: Judgment<Flag> = {
  of: (image) => image.flag,
  describe: (flag) =>
    flag === 1
      ? { icon: Check, label: "Flag", detail: "picked" }
      : flag === -1
        ? { icon: X, label: "Flag", detail: "rejected" }
        : { icon: FlagOff, label: "Flag", detail: "cleared" },
};

function useRecordedJudgment<V>(
  shoot: string | null,
  judgment: Judgment<V>,
  setOne: (vars: { path: string; value: V }) => Promise<unknown>,
  setMany: (values: Map<string, V>) => Promise<BatchResult>,
) {
  const queryClient = useQueryClient();
  const channel = useMemo(
    () => historyChannel((values: Map<string, V>) => landed(setMany(values))),
    [setMany],
  );

  const one = useCallback(
    (path: string, value: V) => {
      const image = cachedImage(queryClient, shoot, path);
      if (!image || judgment.of(image) === value) return;
      const written = setOne({ path, value });
      void written.catch(() => {});
      if (!image.enriched) return;
      void channel.record(
        { ...judgment.describe(value), paths: [path], written },
        new Map([[path, judgment.of(image)]]),
        new Map([[path, value]]),
      );
    },
    [queryClient, shoot, judgment, setOne, channel],
  );

  const many = useCallback(
    (values: Map<string, V>, before: ImageFile[], stack?: Stack) => {
      const [first] = values.values();
      if (first === undefined) return Promise.resolve();
      const written = landed(setMany(values));
      void written.catch(() => {});
      const described = judgment.describe(first);
      void channel.record(
        {
          ...described,
          detail: [
            described.detail,
            stack && `· stack of ${stack.frames.length}`,
          ]
            .filter(Boolean)
            .join(" "),
          paths: [...values.keys()],
          wholeStack: stack !== undefined,
          written,
        },
        new Map(before.map((photo) => [photo.path, judgment.of(photo)])),
        values,
      );
      return written;
    },
    [judgment, setMany, channel],
  );

  return { one, many };
}

export function useRecordedWrites(shoot: string | null) {
  const queryClient = useQueryClient();
  const setEdit = useSetEdit(shoot);
  const pasteEdits = usePasteEdits(shoot);
  const ratings = useRecordedJudgment(
    shoot,
    RATING,
    useSetRating(shoot),
    useSetRatings(shoot),
  );
  const flags = useRecordedJudgment(
    shoot,
    FLAG,
    useSetFlag(shoot),
    useSetFlags(shoot),
  );

  const edits = useMemo(
    () =>
      historyChannel((values: Map<string, Edit>) => landed(pasteEdits(values))),
    [pasteEdits],
  );

  const writeEdit = useCallback(
    (path: string, edit: Edit) => {
      const image = cachedImage(queryClient, shoot, path);
      if (!image || editKey(image.edit) === editKey(edit)) return;
      const written = setEdit({ path, value: edit });
      void written.catch(() => {});
      void edits.record(
        {
          ...describeEdit(image.edit, edit, image.isRaw),
          paths: [path],
          written,
        },
        new Map([[path, image.edit]]),
        new Map([[path, edit]]),
      );
      return written;
    },
    [queryClient, shoot, setEdit, edits],
  );

  const paste = useCallback(
    (
      pasted: Map<string, Edit>,
      described: { icon: LucideIcon; label: string } = PASTED,
    ): Promise<BatchResult> => {
      const batch = pasteEdits(pasted);
      void edits.record(
        {
          ...described,
          paths: [...pasted.keys()],
          written: batch.then((result) => {
            if (result.written === 0) throw new Error("nothing pasted");
          }),
        },
        currentEdits(queryClient, shoot, [...pasted.keys()]),
        pasted,
      );
      return batch;
    },
    [queryClient, shoot, pasteEdits, edits],
  );

  const removalWrites = useRemovalWrites(shoot);
  const removals = useMemo(
    () =>
      historyChannel((values: Map<string, Removal[]>) =>
        Promise.all(
          Array.from(values, ([path, list]) => removalWrites.set(path, list)),
        ),
      ),
    [removalWrites],
  );
  const changeRemovals = useCallback(
    async (path: string, detail: string, change: () => Promise<Removal[]>) => {
      const before = cachedImage(queryClient, shoot, path)?.removals.list ?? [];
      const after = await change();
      void removals.record(
        { icon: Eraser, label: "Remove", detail, paths: [path] },
        new Map([[path, before]]),
        new Map([[path, after]]),
      );
    },
    [queryClient, shoot, removals],
  );

  return {
    rate: ratings.one,
    rateMany: ratings.many,
    flag: flags.one,
    flagMany: flags.many,
    writeEdit,
    paste,
    fillRemovals: (path: string, selections: MaskPoint[][]) =>
      changeRemovals(path, "filled", () =>
        removalWrites.fill(path, selections),
      ),
    cancelFill: removalWrites.cancel,
    deleteRemoval: (path: string, kept: Removal[]) =>
      changeRemovals(path, "deleted", () => removalWrites.set(path, kept)),
  };
}
