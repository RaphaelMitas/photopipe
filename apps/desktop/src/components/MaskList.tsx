import { Kbd } from "@photopipe/ui/components/kbd";
import { cn } from "@photopipe/ui/lib/utils";
import { Contrast, Eye, EyeOff, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import {
  type Edit,
  fileSrc,
  type ImageFile,
  type Mask,
  type MaskShape,
  maskName,
} from "@/lib/core";
import { useMaskOverlay } from "@/lib/queries";
import type { MaskSession } from "@/lib/useMaskSession";
import type { SelectionTool } from "@/lib/useSelectionTool";
import { Action } from "./Action";
import { SelectionField } from "./SelectionField";

const CHIPS: MaskShape[] = [
  { source: "subject", inverted: false, points: [] },
  { source: "people", inverted: false, points: [] },
  { source: "subject", inverted: true, points: [] },
];

const reveal = (field: HTMLElement | null) =>
  field?.scrollIntoView({ block: "nearest" });

const THUMB = "size-6 shrink-0 overflow-hidden rounded-xs border border-border";

type Props = {
  image: ImageFile;
  edit: Edit;
  masks: MaskSession;
  select: SelectionTool;
};

export function MaskList({ image, edit, masks, select }: Props) {
  if (edit.masks.length === 0 && !masks.creating) return null;
  return (
    <div className="flex flex-col gap-0.5">
      {edit.masks.length > 0 && (
        <>
          <Row
            testid="mask-row-photo"
            selected={masks.target === null}
            onSelect={() => masks.select(null)}
            thumb={<span className={cn(THUMB, "bg-zinc-300")} />}
            name="Photo"
          />
          {edit.masks.map((mask) => (
            <MaskRow
              key={mask.id}
              image={image}
              edit={edit}
              mask={mask}
              masks={masks}
              select={select}
            />
          ))}
        </>
      )}
      {masks.creating && (
        <div
          ref={reveal}
          data-testid="mask-field"
          className="mt-1 flex flex-col gap-1.5"
        >
          <div className="flex flex-wrap gap-1">
            {CHIPS.map((shape) => (
              <button
                key={maskName(shape)}
                type="button"
                data-testid={`mask-chip-${maskName(shape).toLowerCase()}`}
                onPointerEnter={() => masks.hoverChip(shape)}
                onPointerLeave={() => masks.hoverChip(null)}
                onClick={() => masks.add(shape)}
                className="rounded-full border border-border bg-muted px-2 py-0.5 pointer-coarse:px-3 pointer-coarse:py-1.5 text-xs hover:border-primary"
              >
                {maskName(shape)}
              </button>
            ))}
          </div>
          <FieldHint onCancel={masks.cancel}>
            {select.mode ? "Pick one" : "or click the photo"}
          </FieldHint>
        </div>
      )}
    </div>
  );
}

function FieldHint({
  onCancel,
  children,
}: {
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <p className="flex items-center text-2xs text-muted-foreground">
      {children}
      <button
        type="button"
        aria-label="Cancel"
        onClick={onCancel}
        className="relative finger-target ml-auto"
      >
        <Kbd>esc</Kbd>
      </button>
    </p>
  );
}

function Row({
  testid,
  selected,
  dimmed = false,
  onSelect,
  onHover,
  thumb,
  name,
  refine,
  children,
}: {
  testid: string;
  selected: boolean;
  dimmed?: boolean;
  onSelect: () => void;
  onHover?: (over: boolean) => void;
  thumb: ReactNode;
  name: string;
  refine?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      data-testid={testid}
      data-selected={selected}
      onPointerEnter={onHover && (() => onHover(true))}
      onPointerLeave={onHover && (() => onHover(false))}
      className={cn(
        "group flex pointer-coarse:flex-wrap items-center rounded-md border-transparent border-l-2 pr-1 text-xs hover:bg-foreground/5",
        selected && "border-primary bg-muted hover:bg-muted",
      )}
    >
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 py-1 pointer-coarse:py-2 pl-1.5 text-left",
          dimmed && "opacity-40",
        )}
      >
        {thumb}
        <span className="truncate">{name}</span>
      </button>
      {refine}
      {children && (
        <span
          className={cn(
            "hidden group-focus-within:inline-flex group-hover:inline-flex",
            selected && "inline-flex",
          )}
        >
          {children}
        </span>
      )}
    </div>
  );
}

function MaskRow({ image, edit, mask, masks, select }: Props & { mask: Mask }) {
  const matte = useMaskOverlay(image, mask, edit).data;
  const name = maskName(mask);
  const selected = masks.target?.id === mask.id;
  return (
    <Row
      testid={`mask-row-${mask.id}`}
      selected={selected}
      dimmed={mask.hidden}
      onSelect={() => masks.select(mask.id)}
      onHover={(over) => masks.hoverRow(over ? mask.id : null)}
      thumb={
        <span className={cn(THUMB, "bg-black")}>
          {matte && (
            <span
              className="mask-contain mask-center mask-no-repeat block size-full bg-white"
              style={{ maskImage: `url("${fileSrc(matte)}")` }}
            />
          )}
        </span>
      }
      name={name}
      refine={
        selected && (
          <SelectionField
            tool={select}
            className="mr-1 pointer-coarse:order-last pointer-coarse:basis-full pointer-coarse:pb-1 pointer-coarse:pl-9"
          />
        )
      }
    >
      <Action
        label={mask.hidden ? `Show ${name}` : `Hide ${name}`}
        testid="mask-hide"
        active={mask.hidden}
        onClick={() => masks.toggleHidden(mask)}
      >
        {mask.hidden ? <EyeOff /> : <Eye />}
      </Action>
      <Action
        label={`Invert ${name}`}
        testid="mask-invert"
        onClick={() => masks.invert(mask)}
      >
        <Contrast />
      </Action>
      <Action
        label={`Delete ${name}`}
        testid="mask-delete"
        onClick={() => masks.remove(mask)}
      >
        <Trash2 />
      </Action>
    </Row>
  );
}
