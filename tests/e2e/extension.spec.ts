import { test, expect, chromium } from "@playwright/test";
import path from "node:path";
test("MV3 required authorization and demo workflow", async ({}, testInfo) => {
  const dir = path.resolve("dist");
  const launch = () =>
    chromium.launchPersistentContext(testInfo.outputPath("browser-profile"), {
      channel: "chromium",
      executablePath: process.env.ACM_CHROMIUM,
      headless: true,
      args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
    });
  let context = await launch();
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
    const mockApis = () =>
      page.evaluate(() => {
        chrome.permissions.request = (async () =>
          true) as typeof chrome.permissions.request;
        window.fetch = async (input, init) => {
          const url = new URL(String(input));
          if (url.pathname === "/token") {
            const params = new URLSearchParams(init?.body as URLSearchParams);
            if (
              params.get("grant_type") !== "authorization_code" ||
              !params.get("code_verifier") ||
              params.has("client_secret")
            )
              throw Error("Unexpected token exchange");
            return params.get("code") === "2222222"
              ? Response.json({
                  access_token: "fixture-token",
                  expires_in: 300,
                })
              : Response.json(
                  { error: "invalid_grant", error_description: "Invalid code" },
                  { status: 400 },
                );
          }
          if (url.pathname.endsWith("/chats"))
            return Response.json({ items: [] });
          if (url.pathname.endsWith("/users/current"))
            return Response.json({ id: 1 });
          if (url.pathname.endsWith("/spaces")) return Response.json([]);
          throw Error("Unexpected fixture request");
        };
      });
    await mockApis();
    await page
      .getByRole("button", { name: "Авторизоваться в Яндексе" })
      .click();
    const qr = page.getByLabel("QR-код для страницы авторизации Яндекса");
    const code = page.getByLabel("Код подтверждения от Яндекса");
    await expect(qr).toBeVisible();
    const anotherTab = await context.newPage();
    await anotherTab.goto("about:blank");
    await anotherTab.bringToFront();
    await page.waitForTimeout(11000);
    await page.bringToFront();
    await expect(qr).toBeVisible();
    await expect(page.locator("nav")).toHaveCount(0);
    const popup = await context.newPage();
    await popup.goto("chrome-extension://" + id + "/popup.html");
    await expect(
      popup.getByRole("button", { name: "Открыть авторизацию" }),
    ).toBeVisible();
    await expect(popup.locator("nav")).toHaveCount(0);
    await expect(qr).toBeVisible();
    await popup.close();
    await anotherTab.close();
    await code.fill("1111111");
    await page.getByRole("button", { name: "Подтвердить код" }).click();
    await expect(page.getByRole("alert")).toHaveText("Invalid code");
    await expect(qr).toBeVisible();
    await expect(page.locator("nav")).toHaveCount(0);
    await page.reload();
    await expect(qr).toBeVisible();
    await mockApis();
    await code.fill("2222222");
    await page.getByRole("button", { name: "Подтвердить код" }).click();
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
    await page.getByLabel("Запомнить авторизацию").click();
    await expect(page.getByLabel("Запомнить авторизацию")).toBeChecked();
    await expect(page.locator("nav")).toHaveCount(0);
    await page.getByRole("button", { name: "Готово", exact: true }).click();
    await expect(page.locator("nav")).toBeVisible();
    await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("ai-chat-manager");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(["accounts", "cards"], "readwrite");
        const accounts = tx.objectStore("accounts").getAll();
        accounts.onsuccess = () => {
          const account = accounts.result.find((item) => !item.demo);
          for (const [id, title, responsibleId, done, participantIds] of [
            [11, "Моя карточка", 1, false, []],
            [12, "Чужая карточка", 2, false, []],
            [13, "Завершённая карточка", 1, true, [1]],
            [14, "Карточка участника", 2, false, [1]],
          ]) {
            tx.objectStore("cards").put({
              key: account.id + ":" + id,
              accountId: account.id,
              id,
              title,
              responsibleId,
              participantIds,
              spaceId: 9,
              boardId: 1,
              columnId: 2,
              done,
              due: "",
              blocked: false,
              priority: 0,
              description: "",
            });
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      database.close();
    });
    await page.reload();
    await expect(page.getByText("Моя карточка", { exact: true })).toBeVisible();
    await expect(page.getByText("Чужая карточка", { exact: true })).toHaveCount(
      0,
    );
    await expect(page.locator("nav").getByRole("button", { name: "Отчёты", exact: true })).toHaveCount(0);
    await expect(page.locator("nav").getByRole("button", { name: "Диагностика", exact: true })).toHaveCount(0);
    await page.getByLabel("Быстрый поиск").fill("несуществующий запрос");
    await expect(page.getByText("Моя карточка", { exact: true })).toHaveCount(0);
    await page.getByLabel("Быстрый поиск").fill("Моя карточка");
    await expect(page.getByText("Моя карточка", { exact: true })).toBeVisible();
    await page.getByLabel("Быстрый поиск").clear();
    await expect(
      page.locator(".task").filter({ hasText: "Моя карточка" }).getByRole("link", { name: "Открыть в Kaiten" }),
    ).toHaveAttribute(
      "href",
      "https://fixture.kaiten.ru/space/9/boards/card/11",
    );
    await page
      .locator("nav")
      .getByRole("button", { name: /Мои задачи/ })
      .click();
    await expect(page.getByText("Моя карточка", { exact: true })).toBeVisible();
    await expect(page.getByText("Чужая карточка", { exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.locator(".task").filter({ hasText: "Моя карточка" }).getByRole("link", { name: "Открыть в Kaiten" }),
    ).toHaveAttribute(
      "href",
      "https://fixture.kaiten.ru/space/9/boards/card/11",
    );
    await page
      .locator("nav")
      .getByRole("button", { name: /Мои задачи/ })
      .click();
    await expect(
      page.getByText("Чужая карточка", { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("Карточка участника", { exact: true })).toBeVisible();
    await expect(page.getByText("Моя карточка", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Завершённая карточка", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Открыть в Kaiten" }),
    ).toHaveCount(2);
    await page.getByLabel("Роль в задаче").selectOption("participant");
    await expect(page.getByText("Карточка участника", { exact: true })).toBeVisible();
    await expect(page.getByText("Моя карточка", { exact: true })).toHaveCount(0);
    await page.getByLabel("Роль в задаче").selectOption("responsible");
    await expect(page.getByText("Моя карточка", { exact: true })).toBeVisible();
    await expect(page.getByText("Карточка участника", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Настройки", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Автоматическое создание карточек" })).toHaveCount(0);
    await page
      .getByRole("button", { name: "Открыть демо", exact: true })
      .click();
    await page.getByRole("button", { name: "Главная", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Добрый день, Алексей" }),
    ).toBeVisible();
    await expect(page.locator(".message-list .message")).toHaveCount(2);
    await expect(page.getByText("@alex, проверь доступность VPN до конца дня, пожалуйста.")).toBeVisible();
    await expect(page.getByText("@alex, нужно согласовать план релиза.")).toBeVisible();
    await expect(page.getByText("Коллеги, обновили документацию проекта.")).toHaveCount(0);
    await expect(page.getByText("Алексей, когда будет готов отчёт по миграции?")).toHaveCount(0);
    await page.screenshot({
      path: "test-results/dashboard.png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "Сообщения", exact: true }).click();
    await expect(page.getByText("2 записей", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "@alex, проверь доступность VPN до конца дня, пожалуйста.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("@alex, нужно согласовать план релиза."),
    ).toBeVisible();
    await expect(
      page.getByText("Алексей, когда будет готов отчёт по миграции?"),
    ).toHaveCount(0);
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
    const selectionId = "12345678-1234-1234-1234-123456789012";
    await worker.evaluate(async (id) => {
      await chrome.storage.session.set({ ["selection:" + id]: { action: "selection-card", text: "Проверить VPN", expires: Date.now() + 300000 } });
    }, selectionId);
    const selectionTab = await context.newPage();
    await selectionTab.goto("chrome-extension://" + id + "/index.html?selection=" + selectionId);
    await expect(selectionTab.getByLabel("Выделенный текст")).toHaveValue("Проверить VPN");
    await selectionTab.getByRole("button", { name: "Подготовить карточку" }).click();
    await expect(selectionTab.getByRole("heading", { name: "Проект карточки" })).toBeVisible();
    await expect(selectionTab.getByLabel("Название", { exact: true })).toHaveValue("Проверить VPN");
    await selectionTab.getByRole("button", { name: "Отмена" }).click();
    await selectionTab.close();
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
    await context.close();
    context = await launch();
    const restartedWorker =
      context.serviceWorkers()[0] ||
      (await context.waitForEvent("serviceworker"));
    await restartedWorker.evaluate(() => {
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        const headers = new Headers(init?.headers);
        if (
          url.pathname.endsWith("/chats") &&
          headers.get("Authorization") === "OAuth fixture-token"
        )
          return Response.json({ items: [] });
        if (
          url.pathname.endsWith("/spaces") &&
          headers.get("Authorization") === "Bearer fixture-token"
        )
          return Response.json([]);
        if (
          url.pathname.endsWith("/cards") &&
          headers.get("Authorization") === "Bearer fixture-token"
        )
          return Response.json([]);
        return Response.json({}, { status: 401 });
      };
    });
    const restoredPage = await context.newPage();
    await restoredPage.goto(
      "chrome-extension://" +
        new URL(restartedWorker.url()).host +
        "/index.html",
    );
    await expect(restoredPage.locator("nav")).toBeVisible();
    expect(
      await restoredPage.evaluate(async () => {
        const session = await chrome.storage.session.get(null);
        return Object.keys(session).some((key) => key.startsWith("secret:"));
      }),
    ).toBe(false);
    await restoredPage
      .getByRole("button", { name: "Обновить", exact: true })
      .click();
    await expect(
      restoredPage.getByText("Синхронизировано", { exact: true }),
    ).toHaveCount(2);
    await restoredPage
      .getByRole("button", { name: "Настройки", exact: true })
      .click();
    await expect(
      restoredPage.getByLabel("Запомнить авторизацию"),
    ).toBeChecked();
    await restartedWorker.evaluate(() => {
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (
          url.pathname.endsWith("/spaces") &&
          new Headers(init?.headers).get("Authorization") ===
            "Bearer fixture-token"
        )
          return Response.json([]);
        return Response.json({}, { status: 401 });
      };
    });
    await restoredPage
      .getByRole("button", { name: "Главная", exact: true })
      .click();
    await restoredPage
      .getByRole("button", { name: "Обновить", exact: true })
      .click();
    await expect(
      restoredPage.getByText("Нужна повторная авторизация (HTTP 401)", {
        exact: true,
      }),
    ).toHaveCount(2);
    await restoredPage
      .getByRole("button", { name: "Интеграции", exact: true })
      .click();
    await expect(
      restoredPage.getByRole("button", { name: "Авторизоваться в Яндексе" }),
    ).toBeVisible();
    await expect(
      restoredPage.getByRole("button", { name: "Отключить Kaiten" }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
