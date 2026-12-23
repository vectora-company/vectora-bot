import { test, expect } from "@playwright/test";

async function openPanel(page) {
  await page.route("**/api/integrations", route => route.fulfill({ json: { integrations: [] } }));
  await page.goto("/");
  await expect(page.locator("#sessions")).not.toHaveText("—");
}
async function go(page, key) {
  const direct = page.locator('[data-page="' + key + '"]:visible').first();
  if (await direct.count()) await direct.click();
  else {
    await page.locator('.bottom-nav [data-page="morePage"]').click();
    await page.locator("#morePage").getByRole("button", { name: key, exact: true }).click();
  }
}

test("mobile layout, languages and themes fit named widths", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await openPanel(page);
  for (const lang of ["pt", "en", "es"]) {
    await page.evaluate(l => localStorage.setItem("vectora-panel-locale", l), lang);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    for (const theme of ["light", "dark"]) {
      await page.evaluate(t => localStorage.setItem("vectora-panel-theme", t), theme);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      for (const width of [320, 375, 390, 430, 768, 820, 1024, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        if (width <= 768) await expect(page.locator(".bottom-nav")).toBeVisible();
        else await expect(page.locator(".shell > aside")).toBeVisible();
      }
    }
  }
  expect(errors).toEqual([]);
});

test("draft survives navigation and concurrent saves surface conflict", async ({ browser }) => {
  const a = await browser.newPage({ viewport: { width: 390, height: 800 } });
  const b = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await openPanel(a); await openPanel(b);
    await a.locator('.bottom-nav [data-page="morePage"]').click();
    await a.locator("#morePage").getByRole("button", { name: "Persona", exact: true }).click();
    await b.locator('aside [data-page="persona"]').click();
    await a.locator("#personaName").fill("Nome celular");
    await b.locator("#personaName").fill("Nome computador");
    await a.locator('.bottom-nav [data-page="overview"]').click();
    await a.locator('.bottom-nav [data-page="morePage"]').click();
    await a.locator("#morePage").getByRole("button", { name: "Persona", exact: true }).click();
    await expect(a.locator("#personaName")).toHaveValue("Nome celular");
    await b.locator("#save").click();
    await expect(b.locator("#saveBar")).toBeHidden();
    a.once("dialog", dialog => dialog.dismiss());
    await a.locator("#save").click();
    await expect(a.locator("#personaName")).toHaveValue("Nome computador");
    await a.locator("#personaName").fill("Rascunho");
    a.once("dialog", dialog => dialog.accept());
    await a.locator("#discard").click();
    await expect(a.locator("#personaName")).toHaveValue("Nome computador");
  } finally { await a.close(); await b.close(); }
});

test("locale changes preserve drafts and keyboard search reaches sections", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openPanel(page);
  await page.goto("/?lang=pt");
  await expect(page.locator("#sessions")).not.toHaveText("—");
  await page.locator('.bottom-nav [data-page="morePage"]').click();
  await page.locator("#morePage").getByRole("button", { name: "Persona", exact: true }).click();
  await page.locator("#personaName").fill("Rascunho preservado");
  await page.locator('.bottom-nav [data-page="morePage"]').click();
  await page.locator("#morePage").getByRole("button", { name: "Geral", exact: true }).click();
  await page.locator("#locale").selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.locator('.bottom-nav [data-page="morePage"]').click();
  await page.locator("#morePage").getByRole("button", { name: "Persona", exact: true }).click();
  await expect(page.locator("#personaName")).toHaveValue("Rascunho preservado");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.keyboard.press("Control+k");
  await expect(page.locator("#searchInput")).toBeFocused();
  await page.locator("#searchInput").fill("Storage");
  await page.locator("#searchResults button").first().click();
  await expect(page.locator('[data-view="storagePage"]')).toBeVisible();
});
