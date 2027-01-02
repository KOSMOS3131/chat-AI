# 0.1.88

- Bring the desktop app forward with a task picker when no timer is running during working hours; starting a task only starts the local timer.
- Keep the app window above other windows while the task prompt is open.
- Show active task timing on the home dashboard and load Kaiten comment history with pagination.
- Preserve the approved AI endpoint origin in account settings across app updates.

# 0.1.87

- Add a local rescheduling preview for the remaining workday after a task overruns its estimate.
- Preserve task order, use 45-minute estimates when missing, and flag tasks that do not fit before the workday ends.

# 0.1.86

- Add a Kaiten action to move a linked task into work and start its timer.

# 0.1.85

- Add a home dashboard panel to start and track the workday plan.
- Prioritize today's planner tasks in the workday start dialog.

# 0.1.83

- Add a prominent Create Task button to the home dashboard.

# 0.1.81

- Collapse Kaiten board selection in connection settings.

# 0.1.80

- Add three copyable weekly task summary formats to Reports.

# 0.1.78

- Add a dedicated Reports section with today's completed and planned tasks and tracked time.

# 0.1.76

- Improve planner bot timing across profile time zones and local workdays.
- Keep bot reminders reliable after missed schedule checks and repeat overdue reminders daily.
- Make planner bot settings and activity history easier to scan.
- Improve task report AI feedback and update cached Kaiten cards immediately after a confirmed change.
- Add timezone coverage for planner timer starts and daily summaries.
- Document the planned start-of-day workflow.

# 0.1.75

- Add a planner action to move a task into the Kaiten requester tab using a local exclusion flag.

# 0.1.73

- Add a separate Kaiten view for cards where the current user is the requester.
- Keep requester cards out of the general Kaiten card list.

# 0.1.71

- Restore AI usage tracking after the database migration so AI improvements can run.

# 0.1.70

- Put AI-improved task report text back into the report fields and keep the preview in sync.

# 0.1.68

- Include active Kaiten cards where the current user is the owner, in addition to responsible and participant cards.
- Show and allow editing the Kaiten user ID used to find personal cards in settings.

# 0.1.64

- Added planner bots for scheduled timer starts, task-switch reminders, overruns, and daily summaries.
- Added planned start times and duration estimates to local and Kaiten-linked planner tasks.
- Added bot settings and an activity history; Kaiten updates still require confirmation.

# 0.1.61

- Number new Kaiten card titles with the created card ID.
- Select the first available Kaiten board and column for new planner tasks.
- Show today's completed and remaining planner work and move due tasks to tomorrow.
- Show the active task timer in the Windows tray and stop it from the tray menu.

# 0.1.59

- Pace Telemost and Kaiten API requests and honor server rate-limit cooldowns.
- Encode Telemost chat IDs as a single URL path segment when opening messages.

# 0.1.58

- Refined the daily summary with clearer cards, counts, source labels, and empty states.

# 0.1.54

- Keep the planner task form in normal page flow so it does not cover the board while scrolling.

# 0.1.53

- Open assigned Telemost messages through the desktop system URL handler.
- Speed up Telemost synchronization by processing chats concurrently.

# 0.1.52

- Speed up Telemost synchronization by processing chats concurrently.

# 0.1.51

- Open assigned Telemost messages through the system URL handler from the desktop app.

# 0.1.50

- Speed up Kaiten sync by loading independent spaces and personal card queries in parallel.
- Show a clear syncing status instead of a progress value that stayed at 0%.

# 0.1.49

- Added a daily planner summary for completed, remaining, overdue, and unscheduled work, with an evening reminder.
- Added message replies and links between planner tasks and their source messages.
- Added Windows autostart and improved scheduled Telemost and Kaiten monitoring.
- Added completed Kaiten cards to daily summaries and improved personal card selection.
- Added daily commitment tracking with completed, unconfirmed, and blocked states.

# 0.1.48

- Automatically sync Telemost messages on the configured monitoring interval using saved per-chat cursors.
- Keep locally resolved messages resolved after sync and manual refresh.

# 0.1.45

- Added account switching in the top bar while keeping the sidebar focused on navigation.
- Planner navigation counts only unfinished tasks.
- Removed the duplicate monitored-chat list from settings.

# 0.1.44

- Consolidated the Kaiten task navigation into one personal task section.
- Sync all available Telemost chats automatically.
- Limit Kaiten card sync to active cards where the current user is responsible or a participant.

# 0.1.43

- Automatically monitor newly available Telemost chats while preserving chat exclusions.
- Include active Kaiten cards where the current user is responsible or a participant, including partial member responses.

# 0.1.42

- Telemost mentions are now detected by profile login, name, full name, or aliases.

# 0.1.41

- Grouped navigation into work, sources, planning and tools, and system sections.
- Combined questions, assignments, and commitments as filters in the shared follow-up view.
- Clarified the Kaiten task list label.

# 0.1.38

- Kaiten task filters now include boards, columns, blocking, due dates, and priority.
- Kaiten tasks can be hidden locally and restored from the hidden tasks view.

# 0.1.35

- Added locally stored prompt templates to the AI assistant.

# 0.1.34

- Telemost private chats and their previously cached messages are removed from monitoring.
- Kaiten assignees are selected by login and full name.
- Added grouped report summaries, overdue task filtering, and planner completion controls.

# 0.1.33

- Kaiten monitoring settings now include board search, a compact selected-board list, and a clear description of monitored changes.

# 0.1.30

- Removed the redundant account selector from the sidebar to keep navigation visible without scrolling.

# 0.1.29

- Planner tasks imported into Kaiten can now be removed from the local planner. The Kaiten card remains unchanged.

# 0.1.28

- Kaiten settings now show selected monitoring boards and let you remove them from the list.

# 0.1.27

# 0.1.26

- Kaiten board monitoring can now be selected by space, with boards grouped under their spaces.
- Kaiten space loading now follows pagination and keeps shared boards from appearing as duplicate entries.

# 0.1.25

# 0.1.24

- Скрыты короткие встречи Телемоста из списка чатов в интеграциях.

# 0.1.23

- Added searchable Kaiten board selection in the planner.
- Planner tasks can now be saved locally and imported into Kaiten separately.

# 0.1.22

- Добавлен планировщик задач с редактированием и удалением черновиков, календарём дедлайнов и одноразовыми напоминаниями.
- Напоминания сохраняются локально и проверяются фоновым циклом приложения.

# 0.1.21

# 0.1.20

- Excluded private and meeting chats from monitoring selection; release builds now target Windows only.

# 0.1.19

# 0.1.18

- Добавлены быстрый поиск по сообщениям и задачам, а также меню действий для выделенного текста.
- Добавлена заметная ссылка для перехода к исходному сообщению с открытым вопросом.
- Уведомления открывают раздел уведомлений; автоматическое создание карточек Kaiten ограничено desktop-приложением.

# 0.1.16

- Исправлено открытие ссылок на карточки Kaiten в системном браузере desktop-приложения.
- Закрытие окна сворачивает приложение в системный трей с сохранением мониторинга.
- Добавлены открытие окна и полный выход через меню трея; скачанные обновления устанавливаются при выходе или перезапуске.

# 0.1.15

- Скрыты завершённые карточки Kaiten из списков задач.
- Добавлены задачи, в которых текущий пользователь является участником или ответственным, и фильтр по роли в карточке.

# 0.1.14

- Исправлена зависимость нативной сборки Tauri.
- Опубликован первый публичный desktop-релиз с установщиками для Windows x64, macOS Apple Silicon и Intel, а также подписанными пакетами автообновления.

# 0.1.13

- Добавлена desktop-версия на Tauri для Windows и macOS (Intel и Apple Silicon).
- Поддерживаются подписанные автоматические обновления через GitHub Releases.
- Адаптированы мониторинг, авторизация, уведомления и экспорт отчётов для desktop-приложения.

# 0.1.12

- Добавлено автоматическое восстановление авторизации Телемоста и Kaiten по настройке «Запомнить авторизацию».
- Токены и срок действия OAuth сохраняются зашифрованными в локальной базе, отключение одного сервиса сохраняет подключение другого.
- При ошибке авторизации сервис можно подключить повторно через «Интеграции».

# 0.1.11

- Раздел «Мои задачи» и главная страница показывают активные карточки, назначенные текущему пользователю Kaiten.
- В списках задач добавлена ссылка для перехода к карточке Kaiten.

# 0.1.10

- Раздел «Сообщения» показывает прямые @-упоминания текущего пользователя, включая сохранённую историю.

# 0.1.0

Первая версия: локальная база, четыре интерфейса, API-адаптеры, мониторинг, классификация, демо, отчёты и ассистент.
