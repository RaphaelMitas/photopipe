import { expect, type Page, test } from "@playwright/test";
import { hitAt } from "./hit-at";
import { openShoot, openZell } from "./open-shoot";

test("one surface: grid, shoot in the top bar, export at hand", async ({
  page,
}) => {
  await openZell(page);

  await expect(page.getByTestId("thumb")).toHaveCount(4);
  await expect(page.locator("[data-path='DSC00832.ARW']")).toBeVisible();
  await expect(page.locator("[data-path='DSC00832.jpg']")).toBeVisible();
  await expect(page.locator("[data-path='abends/DSC00938.ARW']")).toBeVisible();

  await expect(page.getByTestId("open-export")).toBeVisible();
  await expect(page.getByTestId("current-shoot")).toContainText("zell");
  await expect(page.getByTestId("back-to-shoots")).toBeVisible();
});

test("the histogram shows a count per rating and filters on click", async ({
  page,
}) => {
  await openZell(page);

  await expect(page.getByTestId("hist-0")).toContainText("3");
  await expect(page.getByTestId("hist-2")).toContainText("1");

  await page.getByTestId("hist-2").click();
  await expect(page.getByTestId("thumb")).toHaveCount(1);
  await expect(page.locator("[data-path='abends/DSC00938.ARW']")).toBeVisible();

  await page.getByTestId("hist-2").click();
  await expect(page.getByTestId("thumb")).toHaveCount(4);

  await page.getByTestId("hist-0").click();
  await expect(page.getByTestId("thumb")).toHaveCount(3);
  await expect(page.locator("[data-path='abends/DSC00938.ARW']")).toHaveCount(
    0,
  );
});

test("multi-select in the grid drives the action bar", async ({ page }) => {
  await openZell(page);
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);

  const thumbs = page.getByTestId("thumb");
  await thumbs.nth(0).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByTestId("selection-count")).toHaveText("1 selected");
  await expect(thumbs.nth(0)).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("loupe")).toHaveCount(0);

  await thumbs.nth(2).click();
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  await expect(page.getByTestId("loupe")).toHaveCount(0);

  await thumbs.nth(0).click();
  await thumbs.nth(3).click({ modifiers: ["Shift"] });
  await expect(page.getByTestId("selection-count")).toHaveText("4 selected");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
  await page.keyboard.press("Meta+a");
  await expect(page.getByTestId("selection-count")).toHaveText("4 selected");
});

test("a click opens the loupe; a long press starts selecting instead", async ({
  page,
}) => {
  await openZell(page);

  await page.getByTestId("thumb").first().click();
  await expect(page.getByTestId("loupe")).toBeVisible();
  await page.keyboard.press("Escape");

  const thumb = page.getByTestId("thumb").first();
  const box = await thumb.boundingBox();
  if (!box) throw new Error("thumb has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();

  await expect(page.getByTestId("selection-count")).toHaveText("1 selected");
  await expect(page.getByTestId("loupe")).toHaveCount(0);
});

test("delete moves the selection to the Trash and the grid follows", async ({
  page,
}) => {
  await openZell(page);
  await expect(page.getByTestId("thumb")).toHaveCount(4);

  await page
    .locator("[data-path='abends/DSC00943.ARW']")
    .click({ modifiers: ["ControlOrMeta"] });
  await page.getByTestId("action-delete").click();

  await expect(page.getByText(/Moved 1 photo to the Trash/)).toBeVisible();
  await expect(page.getByTestId("thumb")).toHaveCount(3);
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
});

test("on iPad delete is permanent, so it asks first", async ({ page }) => {
  await openShoot(page, "2026-07-12_zell", { url: "/?ipad" });
  await expect(page.getByTestId("thumb")).toHaveCount(4);

  await page
    .locator("[data-path='abends/DSC00943.ARW']")
    .click({ modifiers: ["ControlOrMeta"] });
  await page.getByTestId("action-delete").click();
  await expect(page.getByTestId("trash-selection-dialog")).toContainText(
    "can't be undone",
  );
  await expect(page.getByTestId("thumb")).toHaveCount(4);

  await page.getByTestId("trash-selection-confirm").click();
  await expect(page.getByText(/Deleted 1 photo/)).toBeVisible();
  await expect(page.getByTestId("thumb")).toHaveCount(3);
});

async function walkTo40th(page: import("@playwright/test").Page) {
  await expect(page.getByTestId("loupe")).toBeVisible();
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("ArrowRight");
  }
  await expect(page.getByTestId("loupe-name")).toHaveText("DSC01240.ARW");
}

async function expectInView(
  page: import("@playwright/test").Page,
  container: string,
  path: string,
) {
  const viewport = page.getByTestId(container);
  const cell = viewport.locator(`[data-path='${path}']`);
  await expect(cell).toBeVisible();
  await expect(cell).toHaveAttribute("data-current", "true");
  if (container === "grid") {
    await expect(cell).toHaveCSS("outline-style", "solid");
  }
  const box = await cell.boundingBox();
  const bounds = await viewport.boundingBox();
  if (!box || !bounds) throw new Error(`${container} has no box`);
  expect(box.y).toBeGreaterThanOrEqual(bounds.y);
  expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height);
}

test("leaving the loupe puts the grid back on the photo you were on", async ({
  page,
}) => {
  await openShoot(page, "2026-08-01_dolomites");
  await page.getByTestId("thumb").first().click();
  await walkTo40th(page);
  await page.keyboard.press("Escape");
  await expectInView(page, "grid", "DSC01240.ARW");
});

test("the list comes back on the same photo too", async ({ page }) => {
  await openShoot(page, "2026-08-01_dolomites");
  await page.getByTestId("view-list").click();
  await page.getByTestId("image-row").first().click();
  await walkTo40th(page);
  await page.keyboard.press("Escape");
  await expectInView(page, "image-table", "DSC01240.ARW");
});

test("a photo rated out of the filter leaves the grid on its neighbour", async ({
  page,
}) => {
  await openShoot(page, "2026-08-01_dolomites");
  await page.getByTestId("filter-op-unrated").click();
  await page.getByTestId("thumb").first().click();
  await walkTo40th(page);

  await page.keyboard.press("3");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-path='DSC01240.ARW']")).toHaveCount(0);
  await expectInView(page, "grid", "DSC01241.ARW");
});

test("grid and list are two views of the same set", async ({ page }) => {
  await openZell(page);

  await expect(page.getByTestId("grid")).toBeVisible();
  await page.getByTestId("view-list").click();
  await expect(page.getByTestId("image-table")).toBeVisible();
  await expect(page.getByTestId("image-row")).toHaveCount(4);
  await page.getByTestId("view-grid").click();
  await expect(page.getByTestId("grid")).toBeVisible();
});

test("sorting by rating brings the starred photo to the front", async ({
  page,
}) => {
  await openZell(page);
  await expect(page.getByTestId("thumb").first()).toHaveAttribute(
    "data-path",
    "DSC00832.ARW",
  );

  await page.getByTestId("sort").click();
  await page.getByTestId("sort-rating").click();

  await expect(page.getByTestId("sort")).toContainText("Rating");
  await expect(page.getByTestId("thumb").first()).toHaveAttribute(
    "data-path",
    "abends/DSC00938.ARW",
  );
});

const sidebarTrigger = (page: import("@playwright/test").Page) =>
  page.locator("[data-slot='sidebar'] [data-slot='sidebar-trigger']");

const headerTrigger = (page: import("@playwright/test").Page) =>
  page.locator("header [data-slot='sidebar-trigger']");

const sidebar = (page: import("@playwright/test").Page) =>
  page.locator("[data-slot='sidebar']");

test("the sidebar collapses in browse and loupe alike", async ({ page }) => {
  await openZell(page);
  await expect(headerTrigger(page)).toBeHidden();

  await sidebarTrigger(page).click();
  await expect(sidebar(page)).toHaveAttribute("data-state", "collapsed");
  await headerTrigger(page).click();
  await expect(sidebar(page)).toHaveAttribute("data-state", "expanded");
  await expect(headerTrigger(page)).toBeHidden();

  await page.getByTestId("thumb").first().click();
  await expect(page.getByTestId("loupe")).toBeVisible();
  await sidebarTrigger(page).click();
  await expect(sidebar(page)).toHaveAttribute("data-state", "collapsed");
  await headerTrigger(page).click();
  await expect(sidebar(page)).toHaveAttribute("data-state", "expanded");
  await expect(page.getByTestId("back-to-grid")).toBeVisible();
});

test("a collapsed sidebar is out of reach, not just out of sight", async ({
  page,
}) => {
  await openZell(page);
  await sidebarTrigger(page).click();
  await expect(sidebar(page)).toHaveAttribute("data-state", "collapsed");

  const takesFocus = await page.getByTestId("back-to-shoots").evaluate((el) => {
    el.focus();
    return document.activeElement === el;
  });
  expect(takesFocus).toBe(false);
});

test("narrow windows keep a way back to the sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await openZell(page);
  await expect(page.getByTestId("back-to-shoots")).toBeHidden();

  await headerTrigger(page).click();
  await expect(page.getByTestId("back-to-shoots")).toBeVisible();

  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(sidebar(page)).toHaveAttribute("data-state", "expanded");
  await sidebarTrigger(page).click();
  await expect(sidebar(page)).toHaveAttribute("data-state", "collapsed");

  await page.setViewportSize({ width: 600, height: 800 });
  await page.waitForTimeout(500);
  await expect(page.getByTestId("back-to-shoots")).toBeHidden();
});

test("a new project is created from the library and opens empty", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("root-input").fill("/fake");
  await page.getByTestId("root-submit").click();

  await page.getByTestId("new-project").click();
  await page.getByTestId("project-name").fill("riverside");
  await page.getByTestId("project-notes").fill("client wants 12 finals");
  await expect(page.getByTestId("project-day")).toHaveCount(0);
  await page.getByTestId("create-project").click();

  await expect(page.getByText(/Created riverside/)).toBeVisible();
  await expect(page.getByTestId("browser-empty")).toContainText(
    "subfolders are fine",
  );
  await expect(page.getByTestId("empty-import")).toBeVisible();
  await expect(page.getByTestId("import-files")).toBeVisible();
  await page.getByTestId("back-to-shoots").click();
  await expect(
    page.getByText("client wants 12 finals", { exact: false }),
  ).toBeVisible();
});

test("library cards show a cover and open project settings", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("root-input").fill("/fake");
  await page.getByTestId("root-submit").click();

  await expect(page.getByTestId("shoot-cover").first()).toBeVisible();

  await page.getByTestId("shoot-settings-2026-07-12_zell").click();
  await expect(page.getByTestId("project-name")).toHaveValue("2026-07-12_zell");
  await expect(page.getByTestId("project-day")).toHaveAttribute(
    "data-day",
    "2026-07-12",
  );
  await expect(page.getByTestId("project-notes")).toHaveValue(
    "Golden hour at the river",
  );
  await page.getByTestId("project-name").fill("zell-revisited");

  const covers = page.getByTestId("cover-choice");
  await covers.nth(1).click();
  await expect(covers.nth(1)).toHaveAttribute("data-chosen", "true");

  await page.getByTestId("save-shoot-settings").click();
  await expect(page.getByText(/Renamed to zell-revisited/)).toBeVisible();
});

test("the date field suggests the first photo's date, and is editable", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByTestId("root-input").fill("/fake");
  await page.getByTestId("root-submit").click();

  await page.getByTestId("shoot-settings-misc").click();
  const dateField = page.getByTestId("project-day");
  await expect(dateField).toHaveAttribute("data-day", "");
  await dateField.click();
  await expect(dateField).toHaveAttribute("data-day", "2026-07-12");
  await page.getByRole("button", { name: /July 2nd, 2026/ }).click();
  await expect(dateField).toHaveAttribute("data-day", "2026-07-02");
  await dateField.click();
  await page.getByTestId("project-day-clear").click();
  await expect(dateField).toHaveAttribute("data-day", "");
  await dateField.click();
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(dateField).toHaveAttribute("data-day", "");
  await page.keyboard.press("Escape");
  await page.getByTestId("save-shoot-settings").click();
  await expect(page.getByTestId("shoot-settings-misc")).toBeVisible();

  await page.getByTestId("shoot-settings-2026-07-12_zell").click();
  await dateField.click();
  await page.getByTestId("project-day-clear").click();
  await dateField.click();
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(dateField).toHaveAttribute("data-day", "");
});

test("a library that is still indexing says so and holds edits back", async ({
  page,
}) => {
  await page.goto("/?indexing=1");
  await page.getByTestId("root-input").fill("/fake");
  await page.getByTestId("root-submit").click();

  await expect(page.getByTestId("shoot-2026-07-12_zell")).toBeVisible();
  await expect(page.getByTestId("indexing-status")).toContainText(
    "Indexing 12,800 of 41,203",
  );

  await page.getByTestId("shoot-2026-07-12_zell").click();
  await expect(page.getByTestId("ratings-indexing")).toBeVisible();

  await page.getByTestId("thumb").first().click();
  await expect(page.getByTestId("loupe")).toBeVisible();
  await expect(page.getByTestId("edit-not-indexed")).toBeVisible();
  await expect(page.getByTestId("exposure")).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(
    page.getByText("Still reading this photo's existing edits"),
  ).toBeVisible();
  await expect(page.getByTestId("crop-angle-hud")).toHaveCount(0);
});

async function expectToolbarClearOfDrawer(
  page: Page,
  width: number,
  url = "/",
) {
  await page.setViewportSize({ width, height: 1180 });
  await openShoot(page, "2026-07-12_zell", { url });
  await page
    .getByTestId("thumb")
    .first()
    .click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("x");
  await page.keyboard.press("Meta+c");
  await expect(page.getByTestId("action-paste-settings")).toBeVisible();
  await expect(page.getByTestId("trash-rejects")).toBeVisible();
  await page.getByTestId("open-export").click();
  await expect(page.getByTestId("export-drawer")).toBeVisible();

  const drawer = await page.getByTestId("export-drawer").boundingBox();
  if (!drawer) throw new Error("no drawer");
  for (const id of ["action-clear", "trash-rejects", "sort", "view-list"]) {
    const box = await page.getByTestId(id).boundingBox();
    if (!box) throw new Error(`no ${id}`);
    expect(box.x + box.width).toBeLessThanOrEqual(drawer.x);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);
  const clear = await page.getByTestId("action-clear").boundingBox();
  const remove = await page.getByTestId("action-delete").boundingBox();
  if (!clear || !remove) throw new Error("no selection actions");
  expect(clear.y).toBe(remove.y);
  const nearBottom = remove.y + remove.height - 2;
  expect(await hitAt(page, remove.x + remove.width / 2, nearBottom)).toBe(
    "action-delete",
  );
}

test("at iPad portrait width the toolbar stays clear of the open drawer", async ({
  page,
}) => {
  await expectToolbarClearOfDrawer(page, 820);
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.getByTestId("run-export")).toBeInViewport();
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("the wider touch spacing still keeps the toolbar clear of the drawer", async ({
    page,
  }) => {
    await expectToolbarClearOfDrawer(page, 768, "/?ipad");
  });
});
