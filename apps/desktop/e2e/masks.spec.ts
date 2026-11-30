import { expect, test } from "@playwright/test";
import { openShoot, openZell } from "./open-shoot";

test("a chip becomes a mask that owns the sliders until Photo takes them back", async ({
  page,
}) => {
  await openZell(page);
  await page.getByTestId("thumb").first().click();
  const exposure = page.getByTestId("exposure").getByRole("slider");
  await page.keyboard.press("ArrowUp");
  await expect(exposure).toHaveAttribute("aria-valuenow", "0.25");
  await expect(page.getByTestId("mask-row-photo")).toHaveCount(0);

  await page.keyboard.press("m");
  await page.getByTestId("mask-chip-subject").hover();
  await expect(page.getByTestId("mask-overlay")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mask-field")).toHaveCount(0);
  await expect(page.getByTestId("loupe")).toBeVisible();

  await page.getByTestId("mask-add").click();
  await page.getByTestId("mask-chip-background").click();
  const mask = page.getByRole("button", { name: "Background", exact: true });
  await expect(mask).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("mask-field")).toHaveCount(0);
  await expect(exposure).toHaveAttribute("aria-valuenow", "0");
  await expect(page.getByTestId("enter-crop")).toHaveCount(0);

  await page.keyboard.press("ArrowDown");
  await expect(exposure).toHaveAttribute("aria-valuenow", "-0.25");

  await page.getByRole("button", { name: "Photo", exact: true }).click();
  await expect(exposure).toHaveAttribute("aria-valuenow", "0.25");
  await expect(page.getByTestId("enter-crop")).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("loupe-name")).toHaveText("DSC00832.ARW");
  await mask.click();
  await expect(exposure).toHaveAttribute("aria-valuenow", "-0.25");

  await page.getByTestId("mask-invert").click();
  await expect(
    page.getByRole("button", { name: "Subject", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.getByTestId("mask-delete").click();
  await expect(page.getByTestId("mask-row-photo")).toHaveCount(0);
  await expect(exposure).toHaveAttribute("aria-valuenow", "0.25");
});

test("closing the panel ends the mask session, and M opens both again", async ({
  page,
}) => {
  await openZell(page);
  await page.getByTestId("thumb").first().click();
  await page.keyboard.press("m");
  await page.getByTestId("mask-chip-subject").click();
  const mask = page.getByRole("button", { name: "Subject", exact: true });
  await expect(mask).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("o");
  await expect(page.getByTestId("mask-overlay")).toBeVisible();
  await page.getByTestId("edit-group-masks").click();

  await page.keyboard.press("e");
  await expect(page.getByTestId("mask-overlay")).toHaveCount(0);
  await page.keyboard.press("ArrowUp");

  await page.keyboard.press("m");
  await expect(page.getByTestId("mask-field")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mask-field")).toHaveCount(0);
  await expect(page.getByTestId("loupe")).toBeVisible();
  await expect(page.getByTestId("mask-row-photo")).toHaveAttribute(
    "data-selected",
    "true",
  );
  const exposure = page.getByTestId("exposure").getByRole("slider");
  await expect(exposure).toHaveAttribute("aria-valuenow", "0.25");
});

test("a new mask flashes its overlay, and the flash ends by itself", async ({
  page,
}) => {
  await openZell(page);
  await page.getByTestId("thumb").first().click();
  await page.keyboard.press("m");
  await page.getByTestId("mask-chip-people").press("Enter");
  const overlay = page.getByTestId("mask-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveCount(0);

  await page.getByTestId("mask-invert").press("Enter");
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveCount(0);
});

test("a click on the photo becomes a mask, and Shift-click refines it without adding a row", async ({
  page,
}) => {
  await openZell(page);
  await page.getByTestId("thumb").first().click();
  const photo = page.getByTestId("loupe-image");
  const preview = page.getByTestId("mask-preview");
  const rows = page.getByRole("button", { name: "Object", exact: true });
  await photo.hover();
  await expect(photo).toBeVisible();
  await expect(preview).toHaveCount(0);

  await page.keyboard.press("m");
  await expect(page.getByTestId("mask-field")).toContainText("click the photo");
  await photo.hover({ position: { x: 200, y: 150 } });
  await expect(preview).toBeVisible();

  await photo.click({ position: { x: 200, y: 150 } });
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("aria-pressed", "true");
  await expect(preview).toHaveCount(0);
  await expect(page.getByTestId("mask-overlay")).toBeVisible();
  await expect(page.getByTestId("mask-field")).toBeVisible();
  await expect(page.getByTestId("history-undo")).toBeEnabled();

  const overlay = page.getByTestId("mask-overlay");
  await expect(overlay).toHaveCount(0);
  await rows.hover();
  await expect(overlay).toBeVisible();

  await photo.dblclick({ position: { x: 260, y: 150 } });
  await expect(page.getByTestId("zoom-level")).toHaveCount(0);
  await expect(rows).toHaveCount(2);

  await photo.hover({ position: { x: 270, y: 150 } });
  await expect(preview).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("mask-field")).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await photo.click({ position: { x: 300, y: 150 } });
  await photo.hover({ position: { x: 310, y: 150 } });
  await expect(preview).toHaveCount(0);
  const history = page.getByTestId("history-popover").getByRole("button");
  await page.getByTestId("history-toggle").click();
  await expect(history).toHaveCount(3);
  await page.keyboard.press("Escape");

  await page.keyboard.down("Shift");
  await photo.hover({ position: { x: 320, y: 150 } });
  await expect(preview).toBeVisible();
  await photo.click({ position: { x: 320, y: 150 }, modifiers: ["Shift"] });
  await page.keyboard.up("Shift");
  await expect(preview).toHaveCount(0);
  await expect(rows).toHaveCount(2);

  await page.getByTestId("history-toggle").click();
  await expect(history).toHaveCount(4);
});

test("Add and Subtract refine the selected click mask with plain clicks, and stay off for a Subject mask", async ({
  page,
}) => {
  await openZell(page);
  await page.getByTestId("thumb").first().click();
  const photo = page.getByTestId("loupe-image");
  const rows = page.getByRole("button", { name: "Object", exact: true });
  const add = page.getByTestId("selection-add");
  const subtract = page.getByTestId("selection-subtract");
  const history = page.getByTestId("history-popover").getByRole("button");
  await expect(photo).toBeVisible();
  await expect(add).toHaveCount(0);

  await page.keyboard.press("m");
  await photo.click({ position: { x: 200, y: 150 } });
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(1);
  await expect(add).toHaveAttribute("aria-pressed", "false");

  await add.click();
  await expect(add).toHaveAttribute("aria-pressed", "true");
  await photo.hover({ position: { x: 260, y: 150 } });
  await expect(page.getByTestId("mask-preview")).toBeVisible();
  await photo.click({ position: { x: 260, y: 150 } });
  await expect(rows).toHaveCount(1);
  await expect(add).toHaveAttribute("aria-pressed", "true");

  await subtract.click();
  await expect(add).toHaveAttribute("aria-pressed", "false");
  await photo.click({ position: { x: 300, y: 150 } });
  await expect(rows).toHaveCount(1);
  await page.getByTestId("history-toggle").click();
  await expect(history).toHaveCount(4);
  await page.keyboard.press("Escape");

  await subtract.click();
  await expect(subtract).toHaveAttribute("aria-pressed", "false");
  await photo.click({ position: { x: 320, y: 150 } });
  await photo.hover({ position: { x: 330, y: 150 } });
  await expect(page.getByTestId("mask-preview")).toHaveCount(0);
  await page.getByTestId("history-toggle").click();
  await expect(history).toHaveCount(4);
  await page.keyboard.press("Escape");

  await add.click();
  await page.getByTestId("edit-group-masks").click();
  await expect(add).toHaveCount(0);
  await photo.click({ position: { x: 340, y: 150 } });
  await page.getByTestId("edit-group-masks").click();
  await expect(add).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("history-toggle").click();
  await expect(history).toHaveCount(4);
  await page.keyboard.press("Escape");

  await page.keyboard.press("m");
  await page.getByTestId("mask-chip-subject").click();
  await expect(add).toHaveCount(0);
});

test("with the split on, only the edited half previews and takes a click", async ({
  page,
}) => {
  await openZell(page);
  await page.getByTestId("thumb").first().click();
  const photo = page.getByTestId("loupe-image");
  const preview = page.getByTestId("mask-preview");
  const rows = page.getByRole("button", { name: "Object", exact: true });
  await page.keyboard.press("y");
  await expect(page.getByTestId("loupe-before-image")).toBeVisible();
  await page.keyboard.press("m");
  const box = await photo.boundingBox();
  if (!box) throw new Error("no photo on the stage");

  const before = { x: box.width * 0.25, y: box.height / 2 };
  const edited = { x: box.width * 0.75, y: box.height / 2 };

  await photo.hover({ position: edited });
  await expect(preview).toBeVisible();
  await photo.hover({ position: before });
  await expect(preview).toHaveCount(0);

  await photo.click({ position: before });
  await photo.click({ position: edited });
  await expect(rows).toHaveCount(1);
});

test("a photo whose masks cannot be cut still shows, and says they are missing", async ({
  page,
}) => {
  await openShoot(page, "2026-07-12_zell", { url: "/?nomodel" });
  await page.getByTestId("thumb").first().click();
  await page.keyboard.press("m");
  await page.getByTestId("mask-chip-subject").click();
  await expect(page.getByTestId("loupe-unmasked")).toHaveCount(0);

  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("loupe-unmasked")).toHaveText(
    "Masks not shown",
  );
  await expect(page.getByTestId("loupe-image")).toBeVisible();

  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("loupe-unmasked")).toHaveCount(0);
});

test("a system that cannot mask has no Masks group and M opens nothing", async ({
  page,
}) => {
  await openShoot(page, "2026-07-12_zell", { url: "/?nomasks" });
  await page.getByTestId("thumb").first().click();
  await expect(page.getByTestId("exposure")).toBeVisible();
  await page.keyboard.press("m");
  await expect(page.getByTestId("mask-add")).toHaveCount(0);
  await expect(page.getByTestId("mask-field")).toHaveCount(0);
});

test("the plus in a collapsed group's title opens the group with its field", async ({
  page,
}) => {
  await openZell(page);
  await page.getByTestId("thumb").first().click();
  await page.getByTestId("edit-group-masks").click();
  await page.getByTestId("mask-add").click();
  await expect(page.getByTestId("mask-field")).toBeVisible();

  await page.getByTestId("edit-group-remove").click();
  await page.getByTestId("remove-add").click();
  await expect(page.getByTestId("remove-field")).toBeVisible();
  await expect(page.getByTestId("mask-field")).toHaveCount(0);
});
