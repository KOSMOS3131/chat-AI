import { test, expect, chromium } from "@playwright/test";
import path from "node:path";
test("MV3 required authorization and demo workflow", async () => {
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
    await expect(page.locator("nav")).toHaveCount(0);
    await page.getByRole("button", { name: "Подключить аккаунт" }).click();
    await expect(
      page.getByRole("heading", { name: "Яндекс Телемост" }),
    ).toBeVisible();
    await expect(page.locator("nav")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Закрыть", exact: true }),
    ).toHaveCount(0);
    await page.evaluate(() => {
      chrome.permissions.request = (async () =>
        true) as typeof chrome.permissions.request;
      let approved = false;
      window.addEventListener("fixture-approve", () => {
        approved = true;
      });
      window.fetch = async (input) => {
        const url = new URL(String(input));
        if (url.pathname === "/device/code")
          return Response.json({
            device_code: "fixture-device",
            user_code: "fixture-user",
            verification_url: "https://ya.ru/device",
            interval: 1,
            expires_in: 300,
          });
        if (url.pathname === "/token")
          return approved
            ? Response.json({ access_token: "fixture-token", expires_in: 300 })
            : Response.json(
                { error: "authorization_pending" },
                { status: 400 },
              );
        if (url.pathname.endsWith("/chats"))
          return Response.json({ items: [] });
        if (url.pathname.endsWith("/users/current"))
          return Response.json({ id: 1 });
        if (url.pathname.endsWith("/spaces")) return Response.json([]);
        throw Error("Unexpected fixture request");
      };
    });
    await page
      .getByRole("button", { name: "Авторизоваться в Яндексе" })
      .click();
    await expect(
      page.getByLabel("Введите этот код на странице Яндекса"),
    ).toHaveValue("fixture-user");
    const anotherTab = await context.newPage();
    await anotherTab.goto("about:blank");
    await anotherTab.bringToFront();
    await page.waitForTimeout(11000);
    await page.bringToFront();
    await expect(
      page.getByLabel("Введите этот код на странице Яндекса"),
    ).toHaveValue("fixture-user");
    await expect(page.locator("nav")).toHaveCount(0);
    const popup = await context.newPage();
    await popup.goto("chrome-extension://" + id + "/popup.html");
    await expect(
      popup.getByRole("button", { name: "Открыть авторизацию" }),
    ).toBeVisible();
    await expect(popup.locator("nav")).toHaveCount(0);
    await expect(
      page.getByLabel("Введите этот код на странице Яндекса"),
    ).toHaveValue("fixture-user");
    await popup.close();
    await anotherTab.close();
    await page.evaluate(() =>
      window.dispatchEvent(new Event("fixture-approve")),
    );
    await expect(
      page.getByRole("heading", { name: "Kaiten", exact: true }),
    ).toBeVisible();
    await expect(page.locator("nav")).toHaveCount(0);
    await page.getByLabel("Адрес Kaiten").fill("https://fixture.kaiten.ru");
    await page.getByLabel("Персональный API-токен").fill("fixture-token");
    await page.getByRole("button", { name: "Подключить Kaiten" }).click();
    await expect(
      page.getByRole("heading", { name: "Выбор рабочих пространств" }),
    ).toBeVisible();
    await expect(page.locator("nav")).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Выбор рабочих пространств" }),
    ).toBeVisible();
    await expect(page.locator("nav")).toHaveCount(0);
    await page.getByRole("button", { name: "Готово", exact: true }).click();
    await expect(page.locator("nav")).toBeVisible();
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await page
      .getByRole("button", { name: "Открыть демо", exact: true })
      .click();
    await page.getByRole("button", { name: "Главная", exact: true }).click();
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
    await page.getByLabel("Аккаунт").selectOption({ label: "Мой профиль" });
    await expect(
      page.getByRole("heading", { name: "Главная", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Коллеги, обновили документацию проекта."),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});
