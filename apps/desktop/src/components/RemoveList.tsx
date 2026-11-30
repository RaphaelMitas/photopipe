import { Button } from "@photopipe/ui/components/button";
import { Kbd } from "@photopipe/ui/components/kbd";
import { Progress } from "@photopipe/ui/components/progress";
import { Trash2 } from "lucide-react";
import type { Edit, ImageFile } from "@/lib/core";
import { useFillModel, useRemovalDraft } from "@/lib/queries";
import { useShortcutLabel } from "@/lib/shortcuts";
import { type RemoveSession, reason } from "@/lib/useRemoveSession";
import type { SelectionTool } from "@/lib/useSelectionTool";
import { Action } from "./Action";
import { SelectionField } from "./SelectionField";

const SMALL_KEY = "h-4 min-w-4 px-1 text-2xs";

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

type Props = {
  image: ImageFile;
  edit: Edit;
  remove: RemoveSession;
  select: SelectionTool;
};

export function RemoveList({ image, edit, remove, select }: Props) {
  const applyKey = useShortcutLabel("remove.apply");
  const fill = useFillModel();
  const draft = useRemovalDraft(image, edit, remove.draft);
  const refusal = remove.refusal ?? (draft.error && reason(draft.error));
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
  const marked = remove.draft.length;
  if (image.removals.list.length === 0 && !remove.open) return null;
  return (
    <div className="flex flex-col gap-0.5">
      {image.removals.list.map((removal, index) => (
        <div
          key={removal.id}
          data-testid="removal-row"
          className="flex items-center rounded-md py-1 pointer-coarse:py-2 pr-1 pl-2 text-xs hover:bg-foreground/5"
        >
          <span className="mr-auto truncate">Removal {index + 1}</span>
          <Action
            label={`Delete removal ${index + 1}`}
            testid="removal-delete"
            disabled={remove.busy}
            onClick={() => remove.remove(removal)}
          >
            <Trash2 />
          </Action>
        </div>
      ))}
      {remove.open && !remove.ready && <FillModelCard fill={fill} />}
      {remove.open && remove.ready && (
        <div data-testid="remove-field" className="mt-1 flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            {remove.filling ? (
              "Filling…"
            ) : marked === 0 ? (
              "Click what to remove"
            ) : (
              <>
                <SelectionField tool={select} />
                {marked} marked
              </>
            )}
            {remove.filling ? (
              <Button
                size="xs"
                variant="outline"
                data-testid="remove-cancel"
                onClick={remove.cancel}
                className="ml-auto"
              >
                Cancel
                <Kbd className={SMALL_KEY}>esc</Kbd>
              </Button>
            ) : (
              <Button
                size="xs"
                data-testid="remove-apply"
                disabled={remove.busy || marked === 0 || !!draft.error}
                onClick={remove.fill}
                className="ml-auto"
              >
                Remove
                {applyKey && <Kbd className={SMALL_KEY}>{applyKey}</Kbd>}
              </Button>
            )}
          </div>
          {refusal && (
            <p
              data-testid="remove-refusal"
              className="text-2xs text-destructive"
            >
              {refusal}
            </p>
          )}
        </div>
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
