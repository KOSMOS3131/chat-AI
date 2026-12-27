# AI Chat Manager для Windows

Desktop-приложение использует Tauri 2 и общий интерфейс React, локальную базу IndexedDB и официальные API интеграций. Основная разработка и релизные сборки выполняются для Windows. Сборку macOS готовим отдельно по запросу.

## Разработка

Установите Node.js 22 или новее и Rust stable. На Windows нужны Visual Studio Build Tools с MSVC и Windows SDK, а также WebView2.

```text
npm ci
npm run desktop:dev
npm run desktop:build
```

Локальные установщики находятся в `src-tauri/target/release/bundle`. Команда `npm run build:desktop` проверяет только frontend.

## Подписанные обновления

Для релизов настройте ключи Tauri updater в GitHub Actions: `TAURI_SIGNING_PUBLIC_KEY`, `TAURI_SIGNING_PRIVATE_KEY` и при наличии пароля `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Приватный ключ храните в защищённом месте.

## Публикация

Обновите версию в `package.json` и `src-tauri/tauri.conf.json`, добавьте запись в `CHANGELOG.md`, затем создайте и отправьте тег `v<версия>`. Workflow проверит сборку и тесты, соберёт расширение и Windows установщик, после чего опубликует релиз.
