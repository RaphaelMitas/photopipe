import { expect, type Page, test } from "@playwright/test";
import { openShoot } from "./open-shoot";

async function openLoupe(page: Page, url = "/") {
  await openShoot(page, "2026-07-12_zell", { url });
  await page.getByTestId("thumb").first().click();
  const photo = page.getByTestId("loupe-image");
  await expect(photo).toBeVisible();
  return photo;
}

test("a click marks something, Enter removes it, and undo and the row's delete take it back", async ({
  page,
}) => {
  const photo = await openLoupe(page);
  const rows = page.getByTestId("removal-row");
  const draft = page.getByTestId("removal-draft");
  const apply = page.getByTestId("remove-apply");

  await page.keyboard.press("q");
  await expect(page.getByTestId("remove-field")).toContainText(
    "Click what to remove",
  );
  await expect(apply).toBeDisabled();
  await photo.click({ position: { x: 200, y: 150 } });
  await expect(draft).toBeVisible();
  await expect(rows).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Removal 1");
  await expect(draft).toHaveCount(0);

  await page.keyboard.press("Meta+z");
  await expect(rows).toHaveCount(0);
  await page.keyboard.press("Shift+Meta+z");
  await expect(rows).toHaveCount(1);

  await page.getByTestId("removal-delete").click();
  await expect(rows).toHaveCount(0);
  await page.keyboard.press("Meta+z");
  await expect(rows).toHaveCount(1);
});

test("undo and Escape work on the marks before they touch anything saved", async ({
  page,
}) => {
  const photo = await openLoupe(page);
  const draft = page.getByTestId("removal-draft");
  const field = page.getByTestId("remove-field");

  await page.keyboard.press("q");
  await photo.click({ position: { x: 200, y: 150 } });
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("removal-row")).toHaveCount(1);

  await photo.click({ position: { x: 260, y: 150 } });
  await photo.click({ position: { x: 320, y: 150 } });
  await expect(draft).toBeVisible();
  await page.keyboard.press("Meta+z");
  await expect(draft).toBeVisible();
  await page.keyboard.press("Meta+z");
  await expect(draft).toHaveCount(0);
  await expect(page.getByTestId("removal-row")).toHaveCount(1);

  await photo.click({ position: { x: 260, y: 150 } });
  await page.keyboard.press("Escape");
  await expect(draft).toHaveCount(0);
  await expect(field).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(page.getByTestId("loupe")).toBeVisible();
});

test("without the model, Remove offers the download first", async ({
  page,
}) => {
  const photo = await openLoupe(page, "/?nofill");
  await page.getByTestId("remove-add").click();
  await expect(page.getByTestId("remove-model")).toContainText("205 MB");
  await expect(page.getByTestId("remove-field")).toHaveCount(0);
  await photo.click({ position: { x: 200, y: 150 } });
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("remove-model")).toBeVisible();

  await page.getByTestId("remove-download").click();
  await expect(page.getByTestId("remove-field")).toContainText(
    "Click what to remove",
  );
  await expect(page.getByTestId("removal-draft")).toHaveCount(0);
});

test("opening Remove lets go of the selected mask, and a new mask lets go of Remove", async ({
  page,
}) => {
  const photo = await openLoupe(page);
  await page.keyboard.press("m");
  await photo.click({ position: { x: 200, y: 150 } });
  await page.keyboard.press("Escape");
  const mask = page.getByRole("button", { name: "Object", exact: true });
  await expect(mask).toHaveAttribute("aria-pressed", "true");

  await page.getByTestId("remove-add").click();
  await expect(mask).toHaveAttribute("aria-pressed", "false");
  await photo.click({ position: { x: 260, y: 150 } });
  await expect(page.getByTestId("removal-draft")).toBeVisible();
  await expect(mask).toHaveCount(1);

  await mask.click();
  await expect(page.getByTestId("remove-field")).toHaveCount(0);
});
