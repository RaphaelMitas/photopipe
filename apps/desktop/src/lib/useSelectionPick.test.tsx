import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { noModels } from "@/lib/test-models";
import {
  type Edit,
  type ImageFile,
  identityAdjust,
  identityEdit,
  type Mask,
} from "./core";
import { makeImage } from "./test-image";
import { useMaskSession } from "./useMaskSession";
import { useSelectionPick } from "./useSelectionPick";
import { useSelectionTool } from "./useSelectionTool";

afterEach(cleanup);

const invoke = vi.hoisted(() =>
  vi.fn<
    (
      cmd: string,
      args: { method: string; params?: Record<string, unknown> },
    ) => Promise<unknown>
  >(),
);
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  convertFileSrc: (path: string) => path,
}));

const image = makeImage("a.ARW");

const mask = (id: string, source: Mask["source"]): Mask => ({
  id,
  source,
  inverted: false,
  hidden: false,
  points: source === "click" ? [{ x: 0.2, y: 0.2, include: true }] : [],
  adjust: identityAdjust,
});

function Photo({
  masks: initial = [],
  changeEdit,
}: {
  masks?: Mask[];
  changeEdit?: (image: ImageFile, edit: Edit) => void;
}) {
  const [edit, setEdit] = useState<Edit>({ ...identityEdit, masks: initial });
  const masks = useMaskSession(
    image,
    edit,
    changeEdit ?? ((_, next) => setEdit(next)),
    true,
  );
  const select = useSelectionTool(masks.selecting);
  const pick = useSelectionPick(image, edit, select, () => ({
    x: 0.5,
    y: 0.5,
  }));
  return (
    <>
      <button type="button" onClick={masks.toggleField}>
        field
      </button>
      {edit.masks.map(({ id, points }) => (
        <button key={id} type="button" onClick={() => masks.select(id)}>
          {id} has {points.length}
        </button>
      ))}
      <button type="button" onClick={() => select.arm("add")}>
        add {select.mode === "add" ? "armed" : "off"}
      </button>
      <button type="button" onClick={() => select.arm("subtract")}>
        subtract {select.mode === "subtract" ? "armed" : "off"}
      </button>
      <button type="button" onClick={pick.onClick} {...pick.photoProps}>
        {pick.crosshair && !pick.busy ? "ready" : "waiting"}
      </button>
    </>
  );
}

function show(photo: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {photo}
    </QueryClientProvider>,
  );
}

it("a click lands while the loupe is open, and is dropped once it has closed", async () => {
  const answers: Array<(pick: unknown) => void> = [];
  invoke.mockImplementation((_, { method }) =>
    method === "maskAt"
      ? new Promise((resolve) => answers.push(resolve))
      : Promise.resolve(noModels(16)),
  );
  const changeEdit = vi.fn();
  const { unmount } = show(<Photo changeEdit={changeEdit} />);
  const click = async () => {
    const photo = await screen.findByText("ready");
    fireEvent.pointerDown(photo, { button: 0 });
    fireEvent.click(photo);
    await waitFor(() => expect(answers).toHaveLength(1));
    return answers.splice(0)[0];
  };
  const point = { x: 0.5, y: 0.5, include: true };
  fireEvent.click(screen.getByText("field"));

  (await click())({ png: "", point });
  await waitFor(() => expect(changeEdit).toHaveBeenCalledTimes(1));

  const late = await click();
  unmount();
  late({ png: "", point });
  await new Promise((resolve) => setTimeout(resolve));
  expect(changeEdit).toHaveBeenCalledTimes(1);
});

it("an armed toggle refines the selected click mask without a modifier key, and another mask disarms it", async () => {
  const asked: Array<Record<string, unknown>> = [];
  invoke.mockImplementation(async (_, { method, params }) => {
    if (method !== "maskAt") return noModels(16);
    asked.push(params ?? {});
    return { png: "", point: { x: 0.5, y: 0.5, include: params?.include } };
  });
  show(<Photo masks={[mask("one", "click"), mask("two", "click")]} />);
  const tap = () => {
    const photo = screen.getByText(/ready|waiting/);
    fireEvent.pointerDown(photo, { button: 0 });
    fireEvent.click(photo);
  };

  fireEvent.click(screen.getByText("one has 1"));
  await screen.findByText("waiting");
  tap();
  expect(asked).toHaveLength(0);

  fireEvent.click(screen.getByText("add off"));
  await screen.findByText("ready");
  tap();
  await screen.findByText("one has 2");
  expect(asked[0]).toMatchObject({ include: true, points: [{ x: 0.2 }] });

  fireEvent.click(screen.getByText("subtract off"));
  tap();
  await screen.findByText("one has 3");
  expect(asked[1]).toMatchObject({ include: false });

  fireEvent.click(screen.getByText("two has 1"));
  await screen.findByText("subtract off");
  fireEvent.click(screen.getByText("one has 3"));
  expect(screen.getByText("subtract off")).toBeTruthy();
  tap();
  expect(asked).toHaveLength(2);
});

it("a Subject mask cannot be armed, because it takes no clicks", async () => {
  invoke.mockImplementation(async () => noModels(16));
  show(<Photo masks={[mask("subject", "subject")]} />);
  fireEvent.click(screen.getByText("subject has 0"));
  fireEvent.click(screen.getByText("add off"));
  expect(screen.getByText("add off")).toBeTruthy();
});
