import { test, expect, chromium } from "@playwright/test";
import path from "node:path";
test("MV3 demo workflow", async () => {
  const dir = path.resolve("dist");
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    executablePath: process.env.ACM_CHROMIUM,
    headless: true,
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  try {
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker"));
    const id = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto("chrome-extension://" + id + "/index.html");
    await page
      .getByRole("button", { name: "Открыть демо", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Добрый день, Алексей" }),
    ).toBeVisible();
    await page.screenshot({
      path: "test-results/dashboard.png",
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Поручения", exact: false })
      .first()
      .click();
    await page
      .getByRole("button", { name: "Создать карточку" })
      .first()
      .click();
    await page.getByRole("button", { name: "Подтвердить" }).click();
    await expect(page.locator(".dialog")).toHaveCount(0);
    await page
      .getByRole("button", { name: "Создать карточку" })
      .first()
      .click();
    await page.getByRole("button", { name: "Подтвердить" }).click();
    await expect(
      page.getByText("Карточка уже создана", { exact: true }).last(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Отмена" }).click();
    await page
      .getByRole("button", { name: "ИИ-помощник", exact: true })
      .click();
    await page.getByRole("button", { name: "Что я обещал выполнить?" }).click();
    await page.getByRole("button", { name: "Спросить" }).click();
    await expect(page.locator(".result")).toContainText("Подготовлю");
    await page.goto("chrome-extension://" + id + "/popup.html");
    await expect(
      page.getByRole("heading", { name: "Добрый день, Алексей" }),
    ).toBeVisible();
    await page.goto("chrome-extension://" + id + "/sidepanel.html");
    await expect(
      page.getByRole("heading", { name: "Добрый день, Алексей" }),
    ).toBeVisible();
    await page.goto("chrome-extension://" + id + "/options.html");
    await expect(
      page.getByRole("heading", { name: "Личный профиль" }),
    ).toBeVisible();
    await page.goto("chrome-extension://" + id + "/index.html");
    await expect(page.locator(".content")).toBeVisible();
    await expect(
      page.getByText("Коллеги, обновили документацию проекта."),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});
