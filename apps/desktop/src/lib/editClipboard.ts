import { type Edit, framing, type ImageFile, type Mask } from "./core";

export type EditClipboard = {
  file: Pick<ImageFile, "path" | "mtime" | "isRaw">;
  edit: Edit;
};

type WhiteBalance = Pick<Edit, "temperature" | "tint">;

const isShot = (
  value: number | null | undefined,
  shot: number | null | undefined,
) => value != null && shot != null && Math.abs(value - shot) <= 0.5;

export const followShot = (edit: Edit, shot: WhiteBalance): Edit => ({
  ...edit,
  temperature: isShot(edit.temperature, shot.temperature)
    ? null
    : edit.temperature,
  tint: isShot(edit.tint, shot.tint) ? null : edit.tint,
});

export const travels = (mask: Mask) => mask.source !== "click";

export function pasteEdit(
  target: Edit,
  clipboard: EditClipboard,
  targetRaw: boolean,
): Edit {
  const stays = target.masks.filter((mask) => !travels(mask));
  const copied = clipboard.edit.masks.flatMap((mask) =>
    travels(mask) ? [mask] : stays.filter((own) => own.id === mask.id),
  );
  const pasted: Edit = {
    ...clipboard.edit,
    ...framing(target),
    masks: [...copied, ...stays.filter((own) => !copied.includes(own))],
  };
  if (targetRaw === clipboard.file.isRaw) return pasted;
  return {
    ...pasted,
    temperature: target.temperature ?? null,
    tint: target.tint ?? null,
    denoise: target.denoise ?? null,
  };
}
