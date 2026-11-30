import {
  type DefaultError,
  hashKey,
  keepPreviousData,
  MutationObserver,
  type MutationObserverOptions,
  type QueryClient,
  queryOptions,
  skipToken,
  useIsMutating,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  type CoreMethods,
  coreRequest,
  type Edit,
  type ExportProgress,
  editKey,
  type Flag,
  type ImageFile,
  type MaskPoint,
  type MaskShape,
  normalizeEdit,
  normalizeImage,
  normalizeShoot,
  type Removal,
  type Removals,
  removalsKey,
  type StatusResult,
  shapeKey,
  unedited,
} from "./core";
import { useFeatures } from "./features";
import { fileName } from "./fileName";
import { pluralize } from "./plural";
import { useRawDecoderVersion } from "./rawDecoder";
import type { ViewportRequest } from "./zoom";

export function useShoots(enabled: boolean) {
  return useQuery({
    queryKey: ["shoots"],
    queryFn: async () =>
      (await coreRequest("listShoots")).shoots.map(normalizeShoot),
    enabled,
  });
}

const imagesKey = (shoot: string | null) => ["images", shoot];

function invalidateLibrary(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ["shoots"] });
  queryClient.invalidateQueries({ queryKey: DECODER_AVAILABILITY_KEY });
}

export function useImages(shoot: string | null) {
  return useQuery({
    queryKey: imagesKey(shoot),
    queryFn:
      shoot === null
        ? skipToken
        : async () =>
            (await coreRequest("listImages", { shoot })).images.map(
              normalizeImage,
            ),
  });
}

const RATED_OFFER_MS = 8000;

const PASSES = ["scoreShoot", "stackShoot"] as const;

function usePass(
  method: (typeof PASSES)[number],
  shoot: string | null,
  enabled: boolean,
) {
  const client = useQueryClient();
  const wasRunning = useRef(false);
  const [endedAt, setEndedAt] = useState(0);

  const query = useQuery({
    queryKey: [method, shoot],
    queryFn: shoot === null ? skipToken : () => coreRequest(method, { shoot }),
    enabled,
    refetchInterval: (query) => (query.state.data?.running ? 1000 : false),
  });

  const running = query.data?.running ?? false;
  const lastShoot = useRef(shoot);
  useEffect(() => {
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    if (lastShoot.current !== shoot) {
      lastShoot.current = shoot;
      setEndedAt(0);
      return;
    }
    if (!ended) return;
    setEndedAt(Date.now());
    void client.invalidateQueries({ queryKey: [method, shoot] });
    if (xmpWritesInFlight(client) > 0) markStale(client, shoot);
    else void client.invalidateQueries({ queryKey: imagesKey(shoot) });
  }, [running, shoot, client]);

  return { progress: enabled ? (query.data ?? null) : null, endedAt };
}

export function useScoring(shoot: string | null, enabled: boolean) {
  const { progress, endedAt } = usePass("scoreShoot", shoot, enabled);
  const [justRated, setJustRated] = useState(false);
  useEffect(() => {
    setJustRated(endedAt > 0);
    if (endedAt === 0) return;
    const timer = setTimeout(() => setJustRated(false), RATED_OFFER_MS);
    return () => clearTimeout(timer);
  }, [endedAt]);
  return { progress, justRated };
}

function useLatch(shoot: string | null, enabled: boolean, complete: boolean) {
  const [readyShoot, setReadyShoot] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) setReadyShoot(null);
    else if (complete) setReadyShoot(shoot);
  }, [enabled, complete, shoot]);
  return enabled && (complete || (readyShoot !== null && readyShoot === shoot));
}

export function useStacking(shoot: string | null, enabled: boolean) {
  const { progress } = usePass("stackShoot", shoot, enabled);
  const images = useImages(shoot).data;
  const complete =
    images !== undefined &&
    images.length > 0 &&
    images.every((image) => image.stack !== null && image.enriched);
  return { progress, ready: useLatch(shoot, enabled, complete) };
}

export function useEnriched(shoot: string | null, enabled: boolean) {
  const images = useImages(shoot).data;
  const complete = images?.every((image) => image.enriched) ?? false;
  return useLatch(shoot, enabled, complete);
}

export function useThumbnail(
  file: { path: string; mtime: number } | undefined,
) {
  return useQuery({
    queryKey: ["thumb", file?.path, file?.mtime],
    queryFn: file
      ? async () =>
          (await coreRequest("thumbnail", { path: file.path, maxPixel: 512 }))
            .cachePath
      : skipToken,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

const MASK_OVERLAY_MAX_PIXEL = 2048;

export function useMaskOverlay(
  file: { path: string; mtime: number; removals?: Removals } | undefined,
  shape: MaskShape | null,
  edit: Edit,
) {
  const frame = unedited(edit);
  return useQuery({
    queryKey: [
      "maskOverlay",
      file?.path,
      file?.mtime,
      removalsKey(file?.removals),
      shape && shapeKey(shape),
      editKey(frame),
    ],
    queryFn:
      file && shape
        ? async () =>
            (
              await coreRequest("maskOverlay", {
                path: file.path,
                source: shape.source,
                inverted: shape.inverted,
                points: shape.points,
                edit: frame,
                maxPixel: MASK_OVERLAY_MAX_PIXEL,
              })
            ).cachePath
        : skipToken,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

type RenderFile =
  | (Pick<ImageFile, "path" | "mtime" | "isRaw"> & { removals?: Removals })
  | undefined;

const PREVIEW_MAX_PIXEL = 2560;

const superseded = (error: unknown) => String(error).startsWith("superseded");
const renderRetry = (failures: number, error: unknown) =>
  superseded(error) || failures < 3;

function renderDecoderVersion(file: RenderFile, version: number) {
  return file?.isRaw ? version : undefined;
}

function renderQueryOptions(
  file: RenderFile,
  edit: Edit,
  maxPixel: number,
  viewport?: ViewportRequest["viewport"],
  decoderVersion?: number,
) {
  return queryOptions({
    queryKey: [
      "render",
      file?.path,
      file?.mtime,
      removalsKey(file?.removals),
      editKey(edit),
      maxPixel,
      viewport
        ? `${viewport.left},${viewport.top},${viewport.right},${viewport.bottom}`
        : "",
      decoderVersion ?? "",
    ],
    queryFn: file
      ? () =>
          coreRequest("render", {
            path: file.path,
            edit,
            maxPixel,
            ...(viewport ? { viewport } : {}),
            ...(decoderVersion ? { decoderVersion } : {}),
          })
      : skipToken,
    staleTime: (query) =>
      query.state.data?.unmasked ? 0 : Number.POSITIVE_INFINITY,
    retry: renderRetry,
    retryDelay: (failures, error) =>
      superseded(error) ? 0 : 1000 * 2 ** failures,
    refetchInterval: (query) => (query.state.data?.unmasked ? 5000 : false),
  });
}

export function useRender(file: RenderFile, edit: Edit) {
  const decoder = useRawDecoderVersion();
  return useQuery({
    ...renderQueryOptions(
      file,
      edit,
      PREVIEW_MAX_PIXEL,
      undefined,
      renderDecoderVersion(file, decoder),
    ),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === file?.path ? previous : undefined,
  });
}

export function useDeferredEdit(file: RenderFile, edit: Edit) {
  const deferredEdit = useDeferredValue(edit);
  const deferredPath = useDeferredValue(file?.path);
  return deferredPath === file?.path ? deferredEdit : edit;
}

export function useViewportRender(
  file: RenderFile,
  edit: Edit,
  request: ViewportRequest | null,
) {
  const decoder = useRawDecoderVersion();
  return useQuery({
    ...renderQueryOptions(
      file,
      edit,
      request?.maxPixel ?? 0,
      request?.viewport,
      renderDecoderVersion(file, decoder),
    ),
    select: (preview) => preview.cachePath,
    enabled: request !== null,
  });
}

export function usePrefetchRender(file: RenderFile, edit: Edit | undefined) {
  const queryClient = useQueryClient();
  const decoder = useRawDecoderVersion();
  useEffect(() => {
    if (!file || !edit) return;
    const options = renderQueryOptions(
      file,
      edit,
      PREVIEW_MAX_PIXEL,
      undefined,
      renderDecoderVersion(file, decoder),
    );
    if (queryClient.getQueryState(options.queryKey)?.fetchStatus === "fetching")
      return;
    queryClient.prefetchQuery({
      ...options,
      retry: (failures, error) =>
        renderRetry(failures, error) &&
        (queryClient
          .getQueryCache()
          .find({ queryKey: options.queryKey })
          ?.getObserversCount() ?? 0) > 0,
    });
  }, [queryClient, file, edit, decoder]);
}

export function useRawDefaults(file: RenderFile) {
  const decoderVersion = useRawDecoderVersion();
  return useQuery({
    queryKey: ["rawDefaults", file?.path, file?.mtime, decoderVersion],
    queryFn: file?.isRaw
      ? () => coreRequest("rawDefaults", { path: file.path, decoderVersion })
      : skipToken,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

const SUPPORT_BATCH = 400;

async function decoderSupport(paths: string[]) {
  const total = { raw9: 0, rawTotal: 0 };
  for (let start = 0; start < paths.length; start += SUPPORT_BATCH) {
    const batch = await coreRequest("decoderSupport", {
      paths: paths.slice(start, start + SUPPORT_BATCH),
    });
    total.raw9 += batch.raw9;
    total.rawTotal += batch.rawTotal;
  }
  return total;
}

export function useDecoderSupport(paths: string[], enabled: boolean) {
  const sorted = useMemo(() => [...paths].sort(), [paths]);
  return useQuery({
    queryKey: ["decoderSupport", sorted],
    queryFn: () => decoderSupport(sorted),
    enabled: enabled && sorted.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: keepPreviousData,
  });
}

const DECODER_AVAILABILITY_KEY = ["decoderAvailability"];

export function useRaw9Availability(enabled: boolean) {
  return useQuery({
    queryKey: DECODER_AVAILABILITY_KEY,
    queryFn: async () =>
      (await coreRequest("decoderAvailability")).raw9 ?? null,
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

const MODELS_KEY = ["models"];

function useModels() {
  return useQuery({
    queryKey: MODELS_KEY,
    queryFn: () => coreRequest("models"),
    staleTime: Number.POSITIVE_INFINITY,
    refetchInterval: (query) =>
      query.state.data?.entries.some(({ state }) =>
        ["downloading", "preparing"].includes(state),
      )
        ? 500
        : false,
  });
}

export function useMaskClickLimit() {
  return useModels().data?.tasks.findRegion.clicks ?? 0;
}

export function useFillModel() {
  const queryClient = useQueryClient();
  const models = useModels().data;
  const model = models?.entries.find(
    (entry) => entry.id === models.tasks.fillHole.model,
  );
  const ask = (method: "downloadModel" | "cancelModelDownload") => {
    if (!model) return;
    coreRequest(method, { id: model.id }).then(
      (next) => queryClient.setQueryData(MODELS_KEY, next),
      (error) =>
        toast.error("Could not download the model", {
          description: String(error),
        }),
    );
  };
  return {
    model,
    download: () => ask("downloadModel"),
    cancel: () => ask("cancelModelDownload"),
  };
}

export function useRemovalDraft(
  file: RenderFile,
  edit: Edit,
  selections: MaskPoint[][],
) {
  const frame = unedited(edit);
  return useQuery({
    queryKey: [
      "removalDraft",
      file?.path,
      file?.mtime,
      removalsKey(file?.removals),
      editKey(frame),
      JSON.stringify(selections),
    ],
    queryFn:
      file && selections.length > 0
        ? () =>
            coreRequest("removalDraft", {
              path: file.path,
              edit: frame,
              selections,
              maxPixel: MASK_OVERLAY_MAX_PIXEL,
            })
        : skipToken,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === file?.path ? previous : undefined,
  });
}

export function useRemovalWrites(shoot: string | null) {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const onDisk = (path: string) =>
      cachedImage(queryClient, shoot, path)?.removals.list ?? [];
    const land = async (
      path: string,
      write: () => Promise<{ removals: Removals }>,
    ) => {
      const written = await writeAfterOthers(path, write);
      patchImage(queryClient, shoot, path, written);
      if (xmpWritesInFlight(queryClient) > 0) markStale(queryClient, shoot);
      else void queryClient.invalidateQueries({ queryKey: imagesKey(shoot) });
      return written.removals.list;
    };
    return {
      set: (path: string, removals: Removal[]) =>
        land(path, () =>
          coreRequest("setRemovals", {
            shoot,
            path,
            removals,
            replacing: onDisk(path),
          }),
        ),
      fill: (path: string, selections: MaskPoint[][]) =>
        land(path, () =>
          coreRequest("fillRemovals", {
            shoot,
            path,
            selections,
            replacing: onDisk(path),
          }),
        ),
      cancel: (path: string) => coreRequest("cancelFill", { shoot, path }),
    };
  }, [queryClient, shoot]);
}

export function useCanMask() {
  return useMaskClickLimit() > 0;
}

const SET_RATING_KEY = ["setRating"];
const SET_FLAG_KEY = ["setFlag"];
const TRASH_KEY = ["write", "trash"];
const SET_EDIT_KEY = ["setEdit"];

const XMP_WRITE_KEYS = [SET_RATING_KEY, SET_FLAG_KEY, SET_EDIT_KEY];

function xmpWritesInFlight(queryClient: QueryClient): number {
  return XMP_WRITE_KEYS.reduce(
    (sum, mutationKey) => sum + queryClient.isMutating({ mutationKey }),
    0,
  );
}

const staleLists = new WeakMap<QueryClient, Set<string | null>>();

function markStale(queryClient: QueryClient, shoot: string | null) {
  const shoots = staleLists.get(queryClient) ?? new Set();
  staleLists.set(queryClient, shoots.add(shoot));
}

function markFetching(queryClient: QueryClient, shoot: string | null) {
  if (queryClient.isFetching({ queryKey: imagesKey(shoot) }) > 0) {
    markStale(queryClient, shoot);
  }
}

async function holdImages(queryClient: QueryClient, shoot: string | null) {
  markFetching(queryClient, shoot);
  await queryClient.cancelQueries({ queryKey: imagesKey(shoot) });
}

function releaseImages(queryClient: QueryClient) {
  if (xmpWritesInFlight(queryClient) !== 1) return;
  for (const shoot of staleLists.get(queryClient) ?? []) {
    queryClient.invalidateQueries({ queryKey: imagesKey(shoot) });
  }
  staleLists.delete(queryClient);
}

export function cachedImage(
  queryClient: QueryClient,
  shoot: string | null,
  path: string,
) {
  return queryClient
    .getQueryData<ImageFile[]>(imagesKey(shoot))
    ?.find((image) => image.path === path);
}

function patchImages(
  queryClient: QueryClient,
  shoot: string | null,
  patches: Map<string, Partial<ImageFile>>,
) {
  queryClient.setQueryData<ImageFile[]>(imagesKey(shoot), (old) =>
    old?.map((image) => {
      const patch = patches.get(image.path);
      return patch ? { ...image, ...patch } : image;
    }),
  );
}

const patchImage = (
  queryClient: QueryClient,
  shoot: string | null,
  path: string,
  patch: Partial<ImageFile>,
) => patchImages(queryClient, shoot, new Map([[path, patch]]));

export function currentEdits(
  queryClient: QueryClient,
  shoot: string | null,
  paths: string[],
): Map<string, Edit> {
  const images = queryClient.getQueryData<ImageFile[]>(imagesKey(shoot)) ?? [];
  const byPath = new Map(images.map((image) => [image.path, image.edit]));
  const wanted = new Map<string, Edit>();
  for (const path of paths) {
    const edit = byPath.get(path);
    if (edit) wanted.set(path, edit);
  }
  return wanted;
}

const writesByPath = new Map<string, Promise<unknown>>();

function writeAfterOthers<T>(
  path: string,
  write: (isLatest: () => boolean) => Promise<T>,
): Promise<T> {
  const run = (): Promise<T> => write(() => writesByPath.get(path) === settled);
  const done = (writesByPath.get(path) ?? Promise.resolve()).then(run, run);
  const settled: Promise<void> = done
    .catch(() => undefined)
    .then(() => {
      if (writesByPath.get(path) === settled) writesByPath.delete(path);
    });
  writesByPath.set(path, settled);
  return done;
}

const writeInOrder = <T>(
  path: string,
  write: () => Promise<T>,
): Promise<T | null> =>
  writeAfterOthers(path, async (isLatest) => {
    const answer = await write();
    return isLatest() ? answer : null;
  });

type PhotoField<V> = {
  mutationKey: string[];
  of: (image: ImageFile) => V;
  same: (a: V, b: V) => boolean;
  patch: (value: V) => Partial<ImageFile>;
  write: (shoot: string | null, path: string, value: V) => Promise<V | null>;
  failedOne: (path: string) => string;
  failedMany: (count: number) => string;
};

const RATING_FIELD: PhotoField<number> = {
  mutationKey: SET_RATING_KEY,
  of: (image) => image.rating,
  same: (a, b) => a === b,
  patch: (rating) => ({ rating }),
  write: (shoot, path, rating) =>
    writeInOrder(
      path,
      async () =>
        (await coreRequest("setRating", { shoot, path, rating })).rating,
    ),
  failedOne: (path) => `Rating ${fileName(path)} failed`,
  failedMany: (count) =>
    `${pluralize(count, "photo")} kept the rating they had`,
};

const FLAG_FIELD: PhotoField<Flag> = {
  mutationKey: SET_FLAG_KEY,
  of: (image) => image.flag,
  same: (a, b) => a === b,
  patch: (flag) => ({ flag }),
  write: (shoot, path, flag) =>
    writeInOrder(
      path,
      async () => (await coreRequest("setFlag", { shoot, path, flag })).flag,
    ),
  failedOne: (path) => `Flagging ${fileName(path)} failed`,
  failedMany: (count) => `${pluralize(count, "photo")} kept the flag they had`,
};

const EDIT_FIELD: PhotoField<Edit> = {
  mutationKey: SET_EDIT_KEY,
  of: (image) => image.edit,
  same: (a, b) => editKey(a) === editKey(b),
  patch: (edit) => ({ edit }),
  write: (shoot, path, edit) =>
    writeInOrder(path, async () =>
      normalizeEdit((await coreRequest("setEdit", { shoot, path, edit })).edit),
    ),
  failedOne: (path) => `Saving edits for ${fileName(path)} failed`,
  failedMany: (count) =>
    `${pluralize(count, "photo")} kept the settings they had`,
};

function cachedValue<V>(
  queryClient: QueryClient,
  shoot: string | null,
  path: string,
  field: PhotoField<V>,
): V | undefined {
  const image = cachedImage(queryClient, shoot, path);
  return image && field.of(image);
}

async function writeField<V>(
  queryClient: QueryClient,
  shoot: string | null,
  path: string,
  field: PhotoField<V>,
  value: V,
) {
  const written = await field.write(shoot, path, value);
  if (written !== null) {
    patchImage(queryClient, shoot, path, field.patch(written));
  }
  markFetching(queryClient, shoot);
}

function useMutate<TData, TVariables, TOnMutateResult>(
  options: MutationObserverOptions<
    TData,
    DefaultError,
    TVariables,
    TOnMutateResult
  >,
) {
  const queryClient = useQueryClient();
  const [observer] = useState(() => new MutationObserver(queryClient, options));
  useEffect(() => observer.setOptions(options), [observer, options]);
  useEffect(() => () => observer.reset(), [observer]);
  return observer.mutate;
}

function useFieldWrite<V>(shoot: string | null, field: PhotoField<V>) {
  const queryClient = useQueryClient();
  return useMutate({
    mutationKey: field.mutationKey,
    mutationFn: ({ path, value }: { path: string; value: V }) =>
      writeField(queryClient, shoot, path, field, value),
    onMutate: async (vars) => {
      await holdImages(queryClient, shoot);
      const previous = cachedValue(queryClient, shoot, vars.path, field);
      patchImage(queryClient, shoot, vars.path, field.patch(vars.value));
      return { previous };
    },
    onSettled: (_data, error) => {
      if (error) markStale(queryClient, shoot);
      releaseImages(queryClient);
    },
    onError: (error, vars, context) => {
      if (context?.previous !== undefined) {
        patchImage(
          queryClient,
          shoot,
          vars.path,
          field.patch(context.previous),
        );
      }
      toast.error(field.failedOne(vars.path), { description: String(error) });
    },
  });
}

export const useSetRating = (shoot: string | null) =>
  useFieldWrite(shoot, RATING_FIELD);

export const useSetFlag = (shoot: string | null) =>
  useFieldWrite(shoot, FLAG_FIELD);

export const useSetEdit = (shoot: string | null) =>
  useFieldWrite(shoot, EDIT_FIELD);

export type BatchResult = {
  written: number;
  failed: string[];
  overtaken: number;
};

const BATCH_CONCURRENCY = 4;

function useBatchWrite<V>(shoot: string | null, field: PhotoField<V>) {
  const queryClient = useQueryClient();
  return useMutate({
    mutationKey: field.mutationKey,
    mutationFn: async (values: Map<string, V>): Promise<BatchResult> => {
      const target = shoot;
      const live = (path: string) =>
        cachedValue(queryClient, target, path, field);
      await holdImages(queryClient, target);
      const previous = new Map<string, V>();
      const patches = new Map<string, Partial<ImageFile>>();
      for (const [path, value] of values) {
        const before = live(path);
        if (before !== undefined) previous.set(path, before);
        patches.set(path, field.patch(value));
      }
      patchImages(queryClient, target, patches);

      const queue = values.entries();
      const failed: string[] = [];
      let overtaken = 0;
      const worker = async () => {
        for (const [path, value] of queue) {
          const now = live(path);
          const before = previous.get(path);
          const untouched =
            now === undefined ||
            field.same(now, value) ||
            (before !== undefined && field.same(now, before));
          if (!untouched) {
            overtaken += 1;
            continue;
          }
          try {
            await writeField(queryClient, target, path, field, value);
          } catch {
            failed.push(path);
            if (before !== undefined) {
              patchImage(queryClient, target, path, field.patch(before));
            }
          }
        }
      };
      await Promise.all(
        Array.from(
          { length: Math.min(BATCH_CONCURRENCY, values.size) },
          worker,
        ),
      );
      if (failed.length > 0) {
        markStale(queryClient, target);
        toast.error(field.failedMany(failed.length), {
          description: "Saving failed",
        });
      }
      releaseImages(queryClient);
      return {
        written: values.size - failed.length - overtaken,
        failed,
        overtaken,
      };
    },
  });
}

export const usePasteEdits = (shoot: string | null) =>
  useBatchWrite(shoot, EDIT_FIELD);

export const useSetRatings = (shoot: string | null) =>
  useBatchWrite(shoot, RATING_FIELD);

export const useSetFlags = (shoot: string | null) =>
  useBatchWrite(shoot, FLAG_FIELD);

const TRASH_BLOCKERS = new Set([...XMP_WRITE_KEYS, TRASH_KEY].map(hashKey));

export const useTrashBlocked = () =>
  useIsMutating({
    predicate: ({ options }) =>
      options.mutationKey !== undefined &&
      TRASH_BLOCKERS.has(hashKey(options.mutationKey)),
  }) > 0;

export function useReveal() {
  return useMutation({
    mutationKey: ["write", "reveal"],
    mutationFn: (paths: string[]) => revealItemInDir(paths),
    onError: (error) => {
      toast.error("Could not reveal in Finder", { description: String(error) });
    },
  });
}

export function useTrash(shoot: string | null) {
  const queryClient = useQueryClient();
  const { trash } = useFeatures();
  return useMutation({
    mutationKey: TRASH_KEY,
    mutationFn: (paths: string[]) => coreRequest("trash", { shoot, paths }),
    onSuccess: (result, paths) => {
      const photos = pluralize(paths.length, "photo");
      toast.success(
        trash ? `Moved ${photos} to the Trash` : `Deleted ${photos}`,
        { description: pluralize(result.files, "file") },
      );
      queryClient.invalidateQueries({ queryKey: imagesKey(shoot) });
      invalidateLibrary(queryClient);
    },
    onError: (error) => {
      toast.error("Could not delete", { description: String(error) });
    },
  });
}

export function useUpdateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["write", "updateProject"],
    mutationFn: (vars: CoreMethods["updateProject"]["params"]) =>
      coreRequest("updateProject", vars),
    onSuccess: (result, vars) => {
      if (result.shoot !== vars.shoot) {
        toast.success(`Renamed to ${result.shoot}`);
        queryClient.invalidateQueries({ queryKey: ["images"] });
      }
      invalidateLibrary(queryClient);
    },
    onError: (error) => {
      toast.error("Could not save the project", { description: String(error) });
    },
  });
}

export type ExportJob = ExportProgress & {
  key: string;
  label: string;
  destination: string;
  startedAt: number;
};

export type JobStatus = "running" | "failed" | "partial" | "cancelled" | "done";

export function jobStatus(job: ExportJob): JobStatus {
  if (job.running) return "running";
  if (job.error) return "failed";
  if (job.cancelled) return "cancelled";
  return job.failed > 0 ? "partial" : "done";
}

const EXPORT_POLL_MS = 400;
let nextJobKey = 1;

type JobRow = {
  key: string;
  id: string;
  label: string;
  destination: string;
  startedAt: number;
  initial: ExportProgress;
};

export function useExportJobs() {
  const client = useQueryClient();
  const [rows, setRows] = useState<JobRow[]>([]);

  const results = useQueries({
    queries: rows.map((row) => ({
      queryKey: ["export", row.key],
      queryFn: () => coreRequest("exportStatus", { id: row.id }),
      initialData: row.initial,
      enabled: row.id !== "",
      refetchInterval: (query: { state: { data?: ExportProgress } }) =>
        query.state.data?.running ? EXPORT_POLL_MS : false,
      retry: false,
    })),
  });

  const jobs: ExportJob[] = rows.map((row, index) => ({
    ...row,
    ...(results[index]?.data ?? row.initial),
  }));
  const running = jobs.some((job) => job.running);

  const start = useCallback(
    async (
      job:
        | {
            method: "exportFiles";
            label: string;
            request: CoreMethods["exportFiles"]["params"];
          }
        | {
            method: "importFiles";
            label: string;
            destination: string;
            request: CoreMethods["importFiles"]["params"];
          },
    ): Promise<ExportProgress | null> => {
      const { method, label, request } = job;
      const key = String(nextJobKey++);
      const settled: ExportProgress = {
        id: "",
        done: 0,
        failed: 0,
        total: request.paths.length,
        running: false,
        cancelled: false,
        archiving: false,
        failures: [],
      };
      const row = {
        key,
        label,
        destination:
          job.method === "exportFiles"
            ? job.request.destination
            : job.destination,
        startedAt: Date.now(),
      };
      try {
        const started = await coreRequest(method, request);
        setRows((current) => [
          { ...row, id: started.id, initial: started },
          ...current,
        ]);
        return started;
      } catch (error) {
        setRows((current) => [
          { ...row, id: "", initial: { ...settled, error: String(error) } },
          ...current,
        ]);
        const kind = method === "importFiles" ? "import" : "export";
        toast.error(`Could not start the ${kind}`, {
          description: String(error),
        });
        return null;
      }
    },
    [],
  );

  const cancel = useCallback(
    (key: string) => {
      const row = rows.find((candidate) => candidate.key === key);
      if (!row) return;
      coreRequest("cancelExport", { id: row.id })
        .then((update) => client.setQueryData(["export", key], update))
        .catch((error: unknown) => {
          toast.error("Could not cancel the export", {
            description: String(error),
          });
        });
    },
    [client, rows],
  );

  return { jobs, start, cancel, running };
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["write", "createProject"],
    mutationFn: (vars: CoreMethods["createProject"]["params"]) =>
      coreRequest("createProject", vars),
    onSuccess: (result) => {
      toast.success(`Created ${result.shoot}`);
      invalidateLibrary(queryClient);
    },
    onError: (error) => {
      toast.error("Could not create the project", {
        description: String(error),
      });
    },
  });
}

export function useCaptureDate() {
  return useMutation({
    mutationFn: (path: string) => coreRequest("captureDate", { path }),
    onError: (error) => {
      toast.error("Could not read the photo's date", {
        description: String(error),
      });
    },
  });
}

export type ScanProgress = Pick<
  StatusResult,
  "scanning" | "filesFound" | "filesEnriched"
>;

const IDLE_POLL_MS = 2000;
const INDEXING_POLL_MS = 250;

const NOT_SCANNING: ScanProgress = {
  scanning: false,
  filesFound: 0,
  filesEnriched: 0,
};

export function useLibrarySync(
  enabled: boolean,
  initialGeneration: number | null,
) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<ScanProgress>(NOT_SCANNING);
  const seen = useRef<number | null>(null);
  const pollNow = useRef(() => {});
  const rescan = useMutation({
    mutationFn: () => coreRequest("rescan"),
    scope: { id: "rescan" },
    onSettled: () => pollNow.current(),
    onError: (error) => {
      toast.error("Could not refresh the library", {
        description: String(error),
      });
    },
  });
  const { mutate } = rescan;

  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") mutate();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [enabled, mutate]);

  useEffect(() => {
    if (!enabled) {
      setProgress(NOT_SCANNING);
      return;
    }
    seen.current = initialGeneration;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let polling = false;
    let again = false;

    const poll = async () => {
      polling = true;
      let next = IDLE_POLL_MS;
      try {
        const status = await coreRequest("status", { since: seen.current });
        if (stopped) return;
        setProgress(status);
        next = status.scanning ? INDEXING_POLL_MS : IDLE_POLL_MS;
        if (
          status.generation !== seen.current &&
          xmpWritesInFlight(queryClient) === 0
        ) {
          invalidateLibrary(queryClient);
          for (const shoot of status.changedShoots ?? []) {
            queryClient.invalidateQueries({ queryKey: imagesKey(shoot) });
            for (const method of PASSES) {
              queryClient.invalidateQueries({ queryKey: [method, shoot] });
            }
          }
          seen.current = status.generation;
        }
      } catch {}
      polling = false;
      if (!stopped) timer = setTimeout(poll, again ? 0 : next);
      again = false;
    };
    pollNow.current = () => {
      if (polling) {
        again = true;
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(poll, 0);
    };

    timer = setTimeout(poll, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
      pollNow.current = () => {};
    };
  }, [enabled, initialGeneration, queryClient]);

  const refresh = useCallback(() => {
    if (enabled) mutate();
  }, [enabled, mutate]);

  return { progress, refresh, refreshing: rescan.isPending };
}
