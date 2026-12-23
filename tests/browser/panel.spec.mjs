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

test("edit during a delayed save survives the late response", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openPanel(page);
  await page.locator('aside [data-page="persona"]').click();
  await page.locator("#personaName").fill("Primeiro");
  let release;
  const gate = new Promise(r => release = r);
  await page.route("**/api/config", async route => {
    if (route.request().method() === "PATCH") await gate;
    await route.continue();
  });
  await page.locator("#save").click();
  await page.locator("#personaName").fill("Editado durante");
  release();
  await expect(page.locator("#personaName")).toHaveValue("Editado durante");
  await expect(page.locator("#saveBar")).toBeVisible();
});

test("contrast, 200% zoom and internal overflow across sections", async ({ page }) => {
  await openPanel(page);
  for (const theme of ["light", "dark"]) {
    await page.evaluate(t => localStorage.setItem("vectora-panel-theme", t), theme);
    await page.reload();
    await expect(page.locator("#sessions")).not.toHaveText("—");
    const ratios = await page.evaluate(() => {
      const lum = c => {
        const [r, g, b] = c.match(/\d+/g).slice(0, 3).map(v => {
          const x = Number(v) / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
        return (x + 0.05) / (y + 0.05);
      };
      const body = getComputedStyle(document.body);
      const muted = document.querySelector(".muted");
      const mutedStyle = muted ? getComputedStyle(muted) : body;
      return [ratio(body.color, body.backgroundColor),
        ratio(mutedStyle.color, body.backgroundColor)];
    });
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
  // Zoom de 200% numa janela de 1280 equivale a 640 CSS px de largura útil.
  await page.setViewportSize({ width: 640, height: 400 });
  for (const lang of ["pt", "en", "es"]) {
    await page.evaluate(l => localStorage.setItem("vectora-panel-locale", l), lang);
    await page.reload();
    await expect(page.locator("#sessions")).not.toHaveText("—");
    const overflow = await page.evaluate(() => {
      const bad = [];
      document.querySelectorAll("[data-view]").forEach(view => {
        const wasHidden = view.hidden;
        view.hidden = false;
        if (view.scrollWidth > view.clientWidth + 1) bad.push(view.dataset.view);
        view.hidden = wasHidden;
      });
      return { bad, doc: document.documentElement.scrollWidth };
    });
    expect(overflow.bad).toEqual([]);
    expect(overflow.doc).toBeLessThanOrEqual(640);
  }
  await page.keyboard.press("Escape");
});

test("sidebar and content scroll independently in a short window", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 400 });
  await openPanel(page);
  const nav = page.locator("aside nav");
  const main = page.locator("main");
  expect(await nav.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await nav.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator("#instanceToggle")).toBeInViewport();
  await page.locator('aside [data-page="policy"]').click();
  await expect(page.locator('[data-view="policy"]')).toBeVisible();
  expect(await page.evaluate(() => document.scrollingElement.scrollTop)).toBe(0);
  expect(await main.evaluate(el => getComputedStyle(el).overflowY)).toBe("auto");
});

test("settings navigation and fields follow Vectora surfaces without a left border", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPanel(page);
  const models = page.locator('aside [data-page="provider"]');
  await models.click();
  expect(await models.evaluate(el => getComputedStyle(el).boxShadow)).toBe("none");
  expect(await models.evaluate(el => getComputedStyle(el).borderLeftWidth)).toBe("0px");
  const field = page.locator('label[for="providerBaseUrl"]').locator('..');
  const layout = await field.evaluate(el => ({
    display: getComputedStyle(el).display,
    inputTop: el.querySelector("input").getBoundingClientRect().top,
    labelTop: el.getBoundingClientRect().top,
  }));
  expect(layout.display).toBe("grid");
  expect(layout.inputTop).toBeGreaterThan(layout.labelTop);
  await expect(page.locator('[data-view="provider"]')).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.locator("#providerBaseUrl")).toHaveAttribute("data-slot", "input");
  await expect(page.locator('[data-view="provider"] [data-slot="settings-section-header"]')).toHaveCount(3);
});

test("Vectora settings use searchable navigation and structured model fields", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openPanel(page);
  await page.goto("/?lang=pt");
  await expect(page.locator("#sessions")).not.toHaveText("—");
  await page.locator("#sidebarSearch").fill("Modelos");
  await expect(page.locator('aside nav [data-page]:visible')).toHaveCount(1);
  await page.locator('aside [data-page="provider"]').click();
  await expect(page.locator('[data-view="provider"] .settings-section')).toHaveCount(3);
  await page.locator("#embeddingsModel").fill("embedding-test");
  await page.locator("#sidebarSearch").fill("Provedores");
  await page.locator('aside [data-page="providersPage"]').click();
  await page.locator("#addProfile").click();
  await expect(page.locator("[data-profile-index]")).toHaveCount(1);
  await page.locator('[data-profile-field="name"]').fill("local");
  await page.locator('[data-profile-field="model"]').fill("test-model");
  await page.locator("#sidebarSearch").fill("Modelos");
  await page.locator('aside [data-page="provider"]').click();
  await expect(page.locator("#embeddingsModel")).toHaveValue("embedding-test");
  await expect(page.locator("#saveBar")).toBeVisible();
});
