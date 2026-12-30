import { expect, test, chromium } from "@playwright/test";
import path from "node:path";

test("planner records manual time locally", async ({}, testInfo) => {
  const extensionDir = path.resolve("dist");
  const context = await chromium.launchPersistentContext(
    testInfo.outputPath("planner-profile"),
    {
      channel: "chromium",
      executablePath: process.env.ACM_CHROMIUM,
      headless: true,
      args: [
        "--disable-extensions-except=" + extensionDir,
        "--load-extension=" + extensionDir,
      ],
    },
  );
  try {
    const worker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker"));
    const extensionId = new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto("chrome-extension://" + extensionId + "/index.html");
    await page.getByRole("button", { name: "Планировщик" }).click();
    await page.getByLabel("Название").fill("Подготовить план тестирования");
    await page.getByRole("button", { name: "Сохранить локально" }).click();
    const task = page.getByText("Подготовить план тестирования");
    await expect(task).toBeVisible();
    await page.getByText("Учёт времени").click();
    await page.getByRole("button", { name: "Запустить таймер" }).click();
    await expect(page.getByText("Идёт")).toBeVisible();
    await page.getByRole("button", { name: "Остановить таймер" }).click();
    await page.getByLabel("Добавить время, минуты").fill("25");
    await page.getByRole("button", { name: "Добавить", exact: true }).click();
    await expect(page.getByText("25 мин").first()).toBeVisible();
    await page.getByRole("button", { name: "Исправить" }).first().click();
    await page.getByLabel("Исправленное время, минуты").fill("30");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(page.getByText("30 мин").first()).toBeVisible();
  } finally {
    await context.close();
  }
});
