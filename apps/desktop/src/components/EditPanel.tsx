import { Button } from "@photopipe/ui/components/button";
import { Kbd } from "@photopipe/ui/components/kbd";
import { Separator } from "@photopipe/ui/components/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@photopipe/ui/components/tooltip";
import { cn } from "@photopipe/ui/lib/utils";
import {
  ChevronDown,
  ClipboardPaste,
  Copy,
  Crop,
  Info,
  Plus,
  RotateCcw,
  SquareSplitHorizontal,
  X,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import {
  type Edit,
  type ImageFile,
  identityEdit,
  isIdentityEdit,
  type LocalAdjust,
  maskName,
} from "@/lib/core";
import { CURVE_CHANNELS, isIdentityCurve } from "@/lib/curve";
import {
  COLOR_SLIDERS,
  DENOISE_RANGE,
  EXPOSURE_RANGE,
  kelvin,
  PRESENCE_SLIDERS,
  SIGNED_RANGE,
  type SliderSpec,
  signed,
  storedBalance,
  TONE_SLIDERS,
  temperatureRange,
  tintRange,
} from "@/lib/editSliders";
import { flagPref } from "@/lib/pref";
import {
  useCanMask,
  useDeferredEdit,
  useRaw9Availability,
  useRawDefaults,
  useRender,
} from "@/lib/queries";
import {
  setRawDecoderVersion,
  useRawDecoderQuickSwitch,
  useRawDecoderVersion,
} from "@/lib/rawDecoder";
import { useShortcutLabel } from "@/lib/shortcuts";
import type { CropSession } from "@/lib/useCropSession";
import type { MaskSession } from "@/lib/useMaskSession";
import type { RemoveSession } from "@/lib/useRemoveSession";
import type { SelectionTool } from "@/lib/useSelectionTool";
import { CropPanel } from "./CropTool";
import { CurveEditor } from "./CurveEditor";
import { DecoderSegmented } from "./DecoderSegmented";
import { MaskList } from "./MaskList";
import { RemoveList } from "./RemoveList";
import { ShortcutTooltip } from "./ShortcutTooltip";
import { SliderRow } from "./SliderRow";

type Props = {
  image: ImageFile;
  edit: Edit;
  onChange: (edit: Edit) => void;
  crop: CropSession;
  masks: MaskSession;
  remove: RemoveSession;
  select: SelectionTool;
};

function SliderRows<Key extends SliderSpec["key"]>({
  sliders,
  values,
  onValue,
}: {
  sliders: SliderSpec<Key>[];
  values: Record<Key, number>;
  onValue: (key: Key, value: number) => void;
}) {
  return sliders.map(({ key, label, trackClassName }) => (
    <SliderRow
      key={key}
      label={label}
      value={values[key]}
      display={signed(values[key])}
      {...SIGNED_RANGE}
      step={1}
      testid={key}
      resetLabel={`Reset ${label.toLowerCase()}`}
      trackClassName={trackClassName}
      onValue={(value) => onValue(key, value)}
      onReset={() => onValue(key, 0)}
    />
  ));
}

const sliderSummary = (edit: Edit, sliders: SliderSpec[]): string[] =>
  sliders
    .filter(({ key }) => edit[key] !== 0)
    .map(({ key, short }) => `${short} ${signed(edit[key])}`);

const joined = (parts: string[]): string | null =>
  parts.length ? parts.join(" · ") : null;

const cropSummary = (edit: Edit): string | null => {
  const parts: string[] = [];
  if (edit.rotation) parts.push(`↻${edit.rotation}°`);
  if (edit.crop) parts.push("cropped");
  if (edit.cropAngle) parts.push(`∠${edit.cropAngle.toFixed(1)}°`);
  return joined(parts);
};

const toneSummary = (edit: Edit): string | null => {
  const parts: string[] = [];
  if (edit.exposure !== 0) parts.push(`${signed(edit.exposure, 2)} ev`);
  parts.push(...sliderSummary(edit, TONE_SLIDERS));
  if (CURVE_CHANNELS.some(({ key }) => !isIdentityCurve(edit[key])))
    parts.push("curve");
  return joined(parts);
};

const colorSummary = (edit: Edit, raw: boolean): string | null => {
  const parts: string[] = [];
  if (edit.temperature != null) {
    parts.push(
      raw ? kelvin(edit.temperature) : `temp ${signed(edit.temperature)}`,
    );
  }
  if (edit.tint != null) parts.push(`tint ${signed(edit.tint)}`);
  parts.push(...sliderSummary(edit, COLOR_SLIDERS));
  return joined(parts);
};

const detailSummary = (edit: Edit): string | null =>
  edit.denoise != null ? `dn ${Math.round(edit.denoise)}` : null;

const groupPrefs = new Map<string, ReturnType<typeof flagPref>>();

export function editGroupPref(id: string) {
  const known = groupPrefs.get(id);
  if (known) return known;
  const pref = flagPref(`photopipe.editGroup.${id}`, "open", "closed", true);
  groupPrefs.set(id, pref);
  return pref;
}

function Group({
  id,
  title,
  summary,
  badge,
  action,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  summary?: string | null;
  badge?: ReactNode;
  action?: ReactNode;
  onToggle?: () => void;
  children: ReactNode;
}) {
  const pref = editGroupPref(id);
  const open = pref.use();
  const aside = badge ?? (!open && summary);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          data-testid={`edit-group-${id}`}
          onClick={() => {
            pref.toggle();
            onToggle?.();
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium text-xs"
        >
          <ChevronDown
            className={cn(
              "size-3 shrink-0 text-muted-foreground transition-transform",
              !open && "-rotate-90",
            )}
          />
          {title}
          {aside && (
            <span className="ml-auto overflow-hidden text-ellipsis whitespace-nowrap font-mono text-2xs text-muted-foreground">
              {aside}
            </span>
          )}
        </button>
        {action}
      </div>
      {open && (
        <div className="flex flex-col gap-3 empty:hidden">{children}</div>
      )}
    </div>
  );
}

const SMALL_KEY = "h-4 min-w-4 px-1 text-2xs";

function AddButton({
  label,
  testid,
  shortcut,
  pressed,
  onClick,
}: {
  label: string;
  testid: string;
  shortcut: string | null;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testid}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "relative finger-target -my-0.5 flex h-5 shrink-0 items-center gap-1 rounded-md border px-1",
        pressed
          ? "border-primary text-primary"
          : "border-border text-muted-foreground hover:border-muted-foreground hover:text-foreground",
      )}
    >
      <Plus className="size-3" />
      {shortcut && <Kbd className={SMALL_KEY}>{shortcut}</Kbd>}
    </button>
  );
}

export function EditPanel({
  image,
  edit,
  onChange,
  crop,
  masks,
  remove,
  select,
}: Props) {
  const raw = image.isRaw;
  const rawDefaults = useRawDefaults(raw ? image : undefined);
  const render = useRender(image, useDeferredEdit(image, edit));

  const set = (partial: Partial<Edit>) => onChange({ ...edit, ...partial });

  const target = masks.target;
  const targetBadge = target && (
    <span className="text-mask-foreground">{maskName(target)}</span>
  );
  const values = target?.adjust ?? edit;
  const adjust = (partial: Partial<LocalAdjust>) =>
    target ? masks.adjust(partial) : set(partial);
  const kelvinScale = raw && !target;
  const setTemperature = (value: number | null) =>
    target
      ? masks.adjust({ temperature: value ?? 0 })
      : set({ temperature: value });
  const setTint = (value: number | null) =>
    target ? masks.adjust({ tint: value ?? 0 }) : set({ tint: value });

  const summary = cropSummary(edit);
  const asShotTemperature = rawDefaults.data?.temperature ?? 6500;
  const asShotTint = rawDefaults.data?.tint ?? 0;
  const temperature = target
    ? target.adjust.temperature
    : (edit.temperature ?? (raw ? asShotTemperature : 0));
  const tint = target
    ? target.adjust.tint
    : (edit.tint ?? (raw ? asShotTint : 0));
  const denoise = edit.denoise ?? rawDefaults.data?.denoise ?? 0;
  const cropping = crop.draft !== null;
  const canMask = useCanMask();
  const removeKey = useShortcutLabel("remove.add");
  const maskKey = useShortcutLabel("mask.add");
  const cropKey = useShortcutLabel("crop.enter");

  return (
    <div className="flex flex-col gap-3">
      {canMask && (
        <>
          <div inert={cropping} className={cn(cropping && "opacity-40")}>
            <Group
              id="remove"
              title="Remove"
              badge={image.removals.list.length || null}
              action={
                image.removals.readable && (
                  <AddButton
                    label="Remove something"
                    testid="remove-add"
                    shortcut={removeKey}
                    pressed={remove.open}
                    onClick={remove.toggle}
                  />
                )
              }
              onToggle={remove.close}
            >
              <RemoveList
                image={image}
                edit={edit}
                remove={remove}
                select={select}
              />
            </Group>
          </div>
          <Separator />
          <div
            inert={cropping || remove.busy}
            className={cn(cropping && "opacity-40")}
          >
            <Group
              id="masks"
              title="Masks"
              badge={edit.masks.length || null}
              action={
                <AddButton
                  label="Add a mask"
                  testid="mask-add"
                  shortcut={maskKey}
                  pressed={masks.creating}
                  onClick={masks.toggleField}
                />
              }
              onToggle={() => {
                masks.cancel();
                select.arm(null);
              }}
            >
              <MaskList
                image={image}
                edit={edit}
                masks={masks}
                select={select}
              />
            </Group>
          </div>
          <Separator />
        </>
      )}
      {!target && (
        <>
          {crop.draft ? (
            <CropPanel
              image={image}
              draft={crop.draft}
              onDraft={crop.set}
              onApply={crop.apply}
              onCancel={crop.cancel}
            />
          ) : (
            <button
              type="button"
              data-testid="enter-crop"
              onClick={crop.enter}
              className="relative finger-target flex w-full items-center gap-1.5 text-left font-medium text-xs"
            >
              <Crop className="size-3 shrink-0 text-muted-foreground" />
              <span className="shrink-0">Crop & straighten</span>
              <span className="ml-auto flex min-w-0 items-center gap-1.5">
                {summary && (
                  <span className="truncate font-mono font-normal text-2xs text-muted-foreground">
                    {summary}
                  </span>
                )}
                {cropKey && <Kbd className={SMALL_KEY}>{cropKey}</Kbd>}
              </span>
            </button>
          )}
          <Separator />
        </>
      )}
      <div
        inert={cropping}
        className={cn("flex flex-col gap-3", cropping && "opacity-40")}
      >
        <Group
          id="tone"
          title="Tone"
          summary={toneSummary(edit)}
          badge={targetBadge}
        >
          {!target && (
            <CurveEditor
              edit={edit}
              imageSrc={render.data?.cachePath}
              photo={image.path}
              onChange={set}
            />
          )}
          <SliderRow
            label="Exposure"
            value={values.exposure}
            display={signed(values.exposure, 2)}
            {...EXPOSURE_RANGE}
            step={0.05}
            testid="exposure"
            resetLabel="Reset exposure"
            resetAction="exposure.reset"
            onValue={(exposure) => adjust({ exposure })}
            onReset={() => adjust({ exposure: 0 })}
          />
          <SliderRows
            sliders={TONE_SLIDERS}
            values={values}
            onValue={(key, value) => adjust({ [key]: value })}
          />
        </Group>
        <Separator />
        {!target && (
          <>
            <Group
              id="presence"
              title="Presence"
              summary={joined(sliderSummary(edit, PRESENCE_SLIDERS))}
            >
              <SliderRows
                sliders={PRESENCE_SLIDERS}
                values={edit}
                onValue={(key, value) => set({ [key]: value })}
              />
            </Group>
            <Separator />
          </>
        )}
        <Group
          id="color"
          title="Color"
          summary={colorSummary(edit, raw)}
          badge={targetBadge}
        >
          {kelvinScale ? (
            <SliderRow
              label="Temp"
              value={temperature}
              display={kelvin(temperature)}
              {...temperatureRange(true)}
              step={50}
              testid="temperature"
              resetLabel="Reset to as shot"
              trackClassName="bg-gradient-to-r from-sky-500/70 via-white/20 to-amber-400/80"
              onValue={setTemperature}
              onReset={() => setTemperature(null)}
            />
          ) : (
            <SliderRow
              label="Temp"
              value={temperature}
              display={signed(temperature)}
              {...temperatureRange(false)}
              step={1}
              testid="temperature"
              resetLabel="Reset temperature"
              trackClassName="bg-gradient-to-r from-sky-500/70 via-white/20 to-amber-400/80"
              onValue={(value) => setTemperature(storedBalance(false, value))}
              onReset={() => setTemperature(null)}
            />
          )}
          <SliderRow
            label="Tint"
            value={tint}
            display={signed(tint)}
            {...tintRange(kelvinScale)}
            step={1}
            testid="tint"
            resetLabel={kelvinScale ? "Reset to as shot" : "Reset tint"}
            trackClassName="bg-gradient-to-r from-green-500/70 via-white/20 to-fuchsia-500/70"
            onValue={(value) => setTint(storedBalance(kelvinScale, value))}
            onReset={() => setTint(null)}
          />
          <SliderRows
            sliders={COLOR_SLIDERS}
            values={values}
            onValue={(key, value) => adjust({ [key]: value })}
          />
        </Group>
        {target && (
          <p className="text-2xs text-muted-foreground">
            Crop, curves, presence and denoise stay with the photo.
          </p>
        )}
        {raw && !target && (
          <>
            <Separator />
            <Group id="detail" title="Detail" summary={detailSummary(edit)}>
              <SliderRow
                label="Denoise"
                value={denoise}
                display={`${Math.round(denoise)}`}
                {...DENOISE_RANGE}
                step={1}
                testid="denoise"
                resetLabel="Reset to as decoded"
                trackClassName="bg-gradient-to-r from-zinc-500/60 to-sky-400/70"
                onValue={(value) => set({ denoise: value })}
                onReset={() => set({ denoise: null })}
              />
            </Group>
          </>
        )}
      </div>
    </div>
  );
}

function DecoderStrip() {
  const stored = useRawDecoderVersion();
  const raw9Missing = useRaw9Availability(true).data === false;
  const version = raw9Missing ? 8 : stored;
  const [tipOpen, setTipOpen] = useState(false);
  const openRef = useRef(false);
  const intentRef = useRef<"open" | "close">("open");
  const setOpen = (next: boolean) => {
    openRef.current = next;
    setTipOpen(next);
  };
  return (
    <div
      data-testid="decoder-strip"
      className="flex shrink-0 items-center gap-2 border-border border-t bg-foreground/3 px-3 py-2"
    >
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground text-xs">
        RAW decoder
        <Tooltip open={tipOpen} onOpenChange={setOpen}>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="About the RAW decoder"
              data-testid="decoder-info"
              onPointerDown={() => {
                intentRef.current = openRef.current ? "close" : "open";
              }}
              onClick={(event) => {
                event.preventDefault();
                setOpen(intentRef.current === "open");
              }}
              className="relative finger-target hover:text-foreground"
            >
              <Info className="size-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-56">
            <span>
              {version === 9
                ? "Newest pipeline, strongest denoising."
                : "Fast decode, solid quality."}{" "}
              Applies to every photo, like in Settings.
              <span className="block text-background/70">
                You can hide this switch in Settings.
              </span>
            </span>
          </TooltipContent>
        </Tooltip>
      </span>
      <div className="ml-auto w-32">
        <DecoderSegmented
          value={version}
          testid="decoder-quick"
          raw9Disabled={raw9Missing}
          onChange={(next) => {
            if (next !== version) setRawDecoderVersion(next);
          }}
        />
      </div>
    </div>
  );
}

export function EditSidebar({
  image,
  edit,
  onChange,
  onHold,
  crop,
  split,
  onToggleSplit,
  canPaste,
  onCopySettings,
  onPasteSettings,
  onClose,
  masks,
  remove,
  select,
}: Props & {
  onHold: () => void;
  split: boolean;
  onToggleSplit: () => void;
  canPaste: boolean;
  onCopySettings: () => void;
  onPasteSettings: () => void;
  onClose: () => void;
}) {
  const cropping = crop.draft !== null;
  const quickSwitch = useRawDecoderQuickSwitch();
  return (
    <div
      data-testid="edit-sidebar"
      onPointerDownCapture={(event) => event.button === 0 && onHold()}
      className="flex w-64 shrink-0 flex-col border-border border-l bg-sidebar"
    >
      <div className="flex items-center gap-1 border-border border-b px-3 py-2">
        <span className="font-medium text-sm">Edit</span>
        <ShortcutTooltip label="Compare before and after" action="split.toggle">
          <Button
            variant={split ? "secondary" : "ghost"}
            size="icon"
            data-testid="edit-split"
            aria-label="Compare before and after"
            aria-pressed={split}
            onClick={onToggleSplit}
            disabled={cropping}
            className="ml-auto size-6 text-muted-foreground"
          >
            <SquareSplitHorizontal className="size-3" />
          </Button>
        </ShortcutTooltip>
        <ShortcutTooltip label="Copy settings" action="settings.copy">
          <Button
            variant="ghost"
            size="icon"
            data-testid="edit-copy-settings"
            aria-label="Copy settings"
            onClick={onCopySettings}
            disabled={cropping}
            className="size-6 text-muted-foreground"
          >
            <Copy className="size-3" />
          </Button>
        </ShortcutTooltip>
        <ShortcutTooltip label="Paste settings" action="settings.paste">
          <Button
            variant="ghost"
            size="icon"
            data-testid="edit-paste-settings"
            aria-label="Paste settings"
            onClick={onPasteSettings}
            disabled={cropping || !canPaste}
            className="size-6 text-muted-foreground"
          >
            <ClipboardPaste className="size-3" />
          </Button>
        </ShortcutTooltip>
        <ShortcutTooltip label="Reset all edits">
          <Button
            variant="ghost"
            size="sm"
            data-testid="edit-reset-all"
            onClick={() => onChange({ ...identityEdit })}
            disabled={isIdentityEdit(edit) || cropping}
            className="h-6 px-1.5 text-2xs text-muted-foreground"
          >
            <RotateCcw className="size-3" />
            Reset all
          </Button>
        </ShortcutTooltip>
        <ShortcutTooltip label="Hide edit panel" action="editPanel.toggle">
          <Button
            variant="ghost"
            size="icon"
            data-testid="edit-close"
            aria-label="Hide edit panel"
            onClick={onClose}
            disabled={cropping}
            className="size-6 text-muted-foreground"
          >
            <X />
          </Button>
        </ShortcutTooltip>
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {image.enriched ? (
          <EditPanel
            image={image}
            edit={edit}
            onChange={onChange}
            crop={crop}
            masks={masks}
            remove={remove}
            select={select}
          />
        ) : (
          <p
            data-testid="edit-not-indexed"
            className="text-muted-foreground text-xs"
          >
            Reading this photo's existing edits…
          </p>
        )}
      </div>
      {quickSwitch && image.isRaw && <DecoderStrip />}
    </div>
  );
}
