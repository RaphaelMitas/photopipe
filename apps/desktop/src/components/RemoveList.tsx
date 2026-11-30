import { Button } from "@photopipe/ui/components/button";
import { Kbd } from "@photopipe/ui/components/kbd";
import { Progress } from "@photopipe/ui/components/progress";
import { Plus, Trash2 } from "lucide-react";
import type { Edit, ImageFile } from "@/lib/core";
import { useFillModel, useRemovalDraft } from "@/lib/queries";
import { useShortcutLabel } from "@/lib/shortcuts";
import type { RemoveSession } from "@/lib/useRemoveSession";
import type { SelectionTool } from "@/lib/useSelectionTool";
import { SelectionField } from "./SelectionField";

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

const reason = (error: unknown) => String(error).replace(/^[a-z_]+: /, "");

type Props = {
  image: ImageFile;
  edit: Edit;
  remove: RemoveSession;
  select: SelectionTool;
};

export function RemoveList({ image, edit, remove, select }: Props) {
  const addKey = useShortcutLabel("remove.add");
  const applyKey = useShortcutLabel("remove.apply");
  const fill = useFillModel();
  const draft = useRemovalDraft(image, edit, remove.draft);
  const refusal = remove.refusal ?? (draft.error ? reason(draft.error) : null);
  if (!image.removals.readable) {
    return (
      <p
        data-testid="removals-unreadable"
        className="text-2xs text-muted-foreground"
      >
        This photo has removals from a newer Photopipe. They are kept as they
        are and it cannot be exported here.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-0.5">
      {image.removals.list.map((removal, index) => (
        <div
          key={removal.id}
          data-testid="removal-row"
          className="flex items-center rounded-md py-1 pointer-coarse:py-2 pr-1 pl-2 text-xs hover:bg-foreground/5"
        >
          <span className="truncate">Removal {index + 1}</span>
          <Button
            variant="ghost"
            size="icon"
            data-testid="removal-delete"
            aria-label={`Delete removal ${index + 1}`}
            disabled={remove.busy}
            onClick={() => remove.remove(removal)}
            className="ml-auto size-5 pointer-coarse:size-9 text-muted-foreground [&_svg]:size-3 pointer-coarse:[&_svg]:size-4"
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      {!remove.open ? (
        <button
          type="button"
          data-testid="remove-add"
          onClick={remove.toggle}
          className="mt-1 flex w-full items-center gap-1.5 rounded-md border border-border border-dashed px-2 py-1 pointer-coarse:py-2 text-muted-foreground text-xs hover:border-muted-foreground hover:text-foreground"
        >
          <Plus className="size-3" />
          Remove
          {addKey && <Kbd className="ml-auto">{addKey}</Kbd>}
        </button>
      ) : fill.model?.state === "ready" ? (
        <div data-testid="remove-field" className="mt-1 flex flex-col gap-1.5">
          <SelectionField tool={select} />
          <p className="flex items-center text-2xs text-muted-foreground">
            {remove.filling
              ? "Filling…"
              : remove.draft.length === 0
                ? "Click what to remove"
                : "Click more, or remove what is marked"}
            <button
              type="button"
              aria-label="Cancel"
              onClick={remove.filling ? remove.cancel : remove.close}
              className="relative finger-target ml-auto"
            >
              <Kbd>esc</Kbd>
            </button>
          </p>
          {refusal && (
            <p
              data-testid="remove-refusal"
              className="text-2xs text-destructive"
            >
              {reason(refusal)}
            </p>
          )}
          <Button
            size="sm"
            data-testid="remove-apply"
            disabled={remove.busy || remove.draft.length === 0 || !!draft.error}
            onClick={remove.fill}
            className="text-xs"
          >
            Remove
            {applyKey && <Kbd className="ml-auto">{applyKey}</Kbd>}
          </Button>
        </div>
      ) : (
        <FillModelCard fill={fill} />
      )}
    </div>
  );
}

function FillModelCard({ fill }: { fill: ReturnType<typeof useFillModel> }) {
  const model = fill.model;
  if (!model || model.state === "unsupported") {
    return (
      <p className="mt-1 text-2xs text-muted-foreground">
        Remove is not available on this device yet.
      </p>
    );
  }
  const downloading = ["downloading", "preparing"].includes(model.state);
  return (
    <div
      data-testid="remove-model"
      className="mt-1 flex flex-col gap-1.5 rounded-md border border-border p-2 text-2xs text-muted-foreground"
    >
      <span className="text-foreground text-xs">
        Remove needs the {model.name} model
      </span>
      {downloading ? (
        <>
          <Progress value={(model.progress ?? 1) * 100} className="h-1" />
          <span className="flex">
            {megabytes((model.progress ?? 1) * model.bytes)} of{" "}
            {megabytes(model.bytes)} MB
            <button
              type="button"
              onClick={fill.cancel}
              className="ml-auto underline"
            >
              Cancel
            </button>
          </span>
        </>
      ) : (
        <>
          <span>
            {megabytes(model.bytes)} MB, downloaded once from GitHub.{" "}
            {model.licence}.
          </span>
          {model.state === "failed" && (
            <span className="text-destructive">{model.reason}</span>
          )}
          <Button
            size="sm"
            data-testid="remove-download"
            onClick={fill.download}
            className="text-xs"
          >
            Download
          </Button>
        </>
      )}
    </div>
  );
}
