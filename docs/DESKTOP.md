# AI Chat Manager для Windows и macOS

Desktop-приложение использует Tauri 2 и общий интерфейс React, локальную
базу IndexedDB, правила мониторинга и официальные API интеграций.
Данные desktop-приложения хранятся в его собственном профиле WebView.
При переходе с браузерного расширения потребуется подключить аккаунты заново.

## Разработка

Установите Node.js 22 или новее и Rust stable. На Windows необходимы
Visual Studio Build Tools с MSVC и Windows SDK, а также WebView2.
На macOS установите Xcode Command Line Tools.

```text
npm ci
npm run desktop:dev
npm run desktop:build
```

Локальная сборка без ключа подходит для разработки. Установщики находятся
в `src-tauri/target/release/bundle`. Для проверки только фронтенда применяется
`npm run build:desktop`.

## Настройка подписанных обновлений

Один раз сгенерируйте пару ключей Tauri, указав путь вне репозитория.

```text
npm run tauri -- signer generate -w <secure-path>/ai-chat-manager.key
```

В GitHub-репозитории KOSMOS3131/chat-AI откройте Settings → Secrets and variables → Actions:

- Repository variable `TAURI_SIGNING_PUBLIC_KEY` содержит публичный ключ из файла `.key.pub`.
- Repository secret `TAURI_SIGNING_PRIVATE_KEY` содержит приватный ключ из файла `.key`.
- Repository secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` содержит пароль ключа, если он задан.

Сохраните резервную копию приватного ключа в защищённом месте. Используйте
одну и ту же пару при публикации последующих версий.
Релизы и файл latest.json должны быть доступны установленному приложению
без персонального токена GitHub.

Для распространения macOS через обычную установку также настройте подпись
Developer ID и нотарификацию Apple с секретами
`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
`APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`.
Это отдельная подпись платформы. Для Windows можно дополнительно подключить
сертификат Authenticode.
Если сертификат Apple ещё не настроен, workflow создаёт сборки с подписью
ad-hoc без нотарификации. macOS может потребовать разрешения на первый запуск
в разделе «Конфиденциальность и безопасность» системных настроек.

## Публикация

1. Обновите версию в package.json, package-lock.json, манифестах расширения
   и src-tauri/Cargo.toml, затем создайте тег vX.Y.Z этой версии.
2. При отправке тега в GitHub workflow собирает ZIP расширения,
   EXE для Windows x64, DMG для Apple Silicon и Intel Mac, подписанные
   пакеты обновления и общий latest.json.
3. Релиз публикуется после успешной сборки и проверки подписанных пакетов
   всех трёх платформ.
4. Установленное desktop-приложение проверяет обновление при запуске
   и каждый час, скачивает подписанный пакет в фоне и устанавливает его
   при закрытии окна или после выбора «Установить и перезапустить».

Проверка релизов использует
`https://github.com/KOSMOS3131/chat-AI/releases/latest/download/latest.json`.
Tauri выбирает пакет по операционной системе и архитектуре и проверяет
его криптографическую подпись перед установкой.

## Проверка

Перед первым релизом установите сборку на Windows и обе архитектуры macOS.
После публикации следующей версии проверьте автоматическую загрузку,
установку, повторный запуск и сохранение базы, настроек и авторизаций.
