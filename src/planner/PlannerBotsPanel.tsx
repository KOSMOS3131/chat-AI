import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../database";
import type { Account, PlannerBotId, PlannerBotSettings } from "../types";
import { getBotSettings, saveBotSettings } from "./bot-settings";

const labels: {
  id: PlannerBotId;
  name: string;
  description: string;
  scenario: string;
}[] = [
  {
    id: "day-start",
    name: "Старт дня",
    description:
      "В назначенное время запускает локальный таймер задачи из планировщика.",
    scenario:
      "Срабатывает по времени начала задачи. Не запускает второй таймер, если уже учтена эта задача или работает другой таймер; в последнем случае подсказывает, что проверить. Статус карточки Kaiten не меняет.",
  },
  {
    id: "task-switch",
    name: "Переход между задачами",
    description: "Заранее напоминает о следующей задаче с временем начала.",
    scenario:
      "Выбирает ближайшую незавершённую задачу и напоминает за заданное число минут до её старта.",
  },
  {
    id: "overrun",
    name: "Контроль перерасхода",
    description: "Предупреждает, если таймер превысил оценку задачи.",
    scenario:
      "Сравнивает время текущего таймера с оценкой задачи и выбранным порогом. Предлагает пересмотреть план, но не меняет оценку автоматически.",
  },
  {
    id: "day-summary",
    name: "Итоги дня",
    description:
      "Подводит итоги по хронометражу и выполненным задачам в конце рабочего дня.",
    scenario:
      "Берёт время окончания из расписания профиля, суммирует записи за день и считает завершённые задачи.",
  },
  {
    id: "work-sync",
    name: "Таймер по статусу Kaiten",
    description:
      "Запускает и останавливает локальный таймер вслед за изменением статуса карточки.",
    scenario:
      "Проверяется при синхронизации Kaiten. Бот читает статусы и ведёт локальный таймер, но не меняет карточку и не отправляет запись времени. Отправить время можно вручную из учёта времени.",
  },
  {
    id: "deadlines",
    name: "Контроль сроков",
    description:
      "Заранее напоминает о приближающихся сроках и отмечает просроченные задачи.",
    scenario:
      "Проверяет дату задачи и не завершён ли она. Каждое напоминание отправляется один раз на текущий срок; перенос даты создаёт новый контроль.",
  },
  {
    id: "schedule-conflicts",
    name: "Конфликты расписания",
    description:
      "Находит пересечения запланированных задач с оценками длительности.",
    scenario:
      "Сравнивает начало и оценку длительности незавершённых задач. При изменении времени или оценки проверит конфликт снова.",
  },
];

export function PlannerBotsPanel({ account }: { account: Account }) {
  const settings = useLiveQuery(() => getBotSettings(account.id), [account.id]);
  const runs =
    useLiveQuery(
      () =>
        db.plannerBotRuns
          .where("accountId")
          .equals(account.id)
          .toArray()
          .then((items) => items.sort((a, b) => b.time - a.time).slice(0, 4)),
      [account.id],
    ) || [];
  if (!settings) return null;

  const update = (patch: Partial<PlannerBotSettings>) =>
    void saveBotSettings({ ...settings, ...patch });
  const updateEnabled = (id: PlannerBotId, enabled: boolean) =>
    update({ enabled: { ...settings.enabled, [id]: enabled } });

  return (
    <section className="panel planner-bots">
      <div className="panel-head">
        <div>
          <h2>Боты-помощники</h2>
          <p>
            При синхронизации карточка в работе автоматически попадает в
            планировщик и запускает таймер. При выходе из работы таймер
            останавливается, а завершённое время отправляется в Kaiten. Для
            автоматической реакции приложение должно быть запущено.
          </p>
        </div>
      </div>
      <div className="planner-bot-grid">
        {labels.map((bot) => (
          <div className="planner-bot-card" key={bot.id}>
            <label className="planner-bot-toggle">
              <input
                type="checkbox"
                checked={settings.enabled[bot.id]}
                onChange={(event) =>
                  updateEnabled(bot.id, event.target.checked)
                }
              />
              <strong>{bot.name}</strong>
            </label>
            <small>{bot.description}</small>
            <details className="planner-bot-details">
              <summary>Сценарий работы</summary>
              <small>{bot.scenario}</small>
            </details>
          </div>
        ))}
      </div>
      <div className="planner-bot-options">
        <label>
          Напомнить о переходе за
          <select
            value={settings.switchLeadMinutes}
            onChange={(event) =>
              update({ switchLeadMinutes: Number(event.target.value) })
            }
          >
            <option value={1}>1 мин</option>
            <option value={5}>5 мин</option>
            <option value={10}>10 мин</option>
            <option value={15}>15 мин</option>
          </select>
        </label>
        <label>
          Напоминать о сроке за
          <select
            value={settings.deadlineLeadDays ?? 1}
            onChange={(event) =>
              update({ deadlineLeadDays: Number(event.target.value) })
            }
          >
            <option value={0}>в день срока</option>
            <option value={1}>за 1 день</option>
            <option value={3}>за 3 дня</option>
            <option value={7}>за неделю</option>
          </select>
        </label>
        <label>
          Предупреждать о перерасходе после
          <select
            value={settings.overrunPercent}
            onChange={(event) =>
              update({ overrunPercent: Number(event.target.value) })
            }
          >
            <option value={0}>оценки</option>
            <option value={10}>+10%</option>
            <option value={20}>+20%</option>
            <option value={30}>+30%</option>
            <option value={50}>+50%</option>
          </select>
        </label>
      </div>
      {runs.length > 0 && (
        <div className="planner-bot-history">
          <strong>Последние действия</strong>
          {runs.map((run) => (
            <small key={run.key}>
              {new Date(run.time).toLocaleString("ru-RU", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}{" "}
              · {run.message}
            </small>
          ))}
        </div>
      )}
    </section>
  );
}
