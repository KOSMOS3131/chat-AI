import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../database";
import type { Account, PlannerBotId, PlannerBotSettings } from "../types";
import { getBotSettings, saveBotSettings } from "./bots";

const labels: { id: PlannerBotId; name: string; description: string }[] = [
  { id: "day-start", name: "Старт дня", description: "Запускает таймер задачи по запланированному времени, пока приложение работает в фоне." },
  { id: "task-switch", name: "Переход между задачами", description: "Заранее напоминает о следующей задаче с временем начала." },
  { id: "overrun", name: "Контроль перерасхода", description: "Предупреждает, если таймер превысил оценку задачи." },
  { id: "day-summary", name: "Итоги дня", description: "Подводит итоги по хронометражу и выполненным задачам в конце рабочего дня." },
];

export function PlannerBotsPanel({ account }: { account: Account }) {
  const settings = useLiveQuery(() => getBotSettings(account.id), [account.id]);
  const runs = useLiveQuery(
    () => db.plannerBotRuns.where("accountId").equals(account.id).toArray()
      .then((items) => items.sort((a, b) => b.time - a.time).slice(0, 4)),
    [account.id],
  ) || [];
  if (!settings) return null;

  const update = (patch: Partial<PlannerBotSettings>) => void saveBotSettings({ ...settings, ...patch });
  const updateEnabled = (id: PlannerBotId, enabled: boolean) =>
    update({ enabled: { ...settings.enabled, [id]: enabled } });

  return (
    <section className="panel planner-bots">
      <div className="panel-head">
        <div>
          <h2>Боты-помощники</h2>
          <p>Работают с задачами планировщика, в том числе добавленными из Kaiten. Внешние карточки не меняют.</p>
        </div>
      </div>
      <div className="planner-bot-grid">
        {labels.map((bot) => (
          <label className="planner-bot-card" key={bot.id}>
            <span className="planner-bot-toggle">
              <input type="checkbox" checked={settings.enabled[bot.id]} onChange={(event) => updateEnabled(bot.id, event.target.checked)} />
              <strong>{bot.name}</strong>
            </span>
            <small>{bot.description}</small>
          </label>
        ))}
      </div>
      <div className="planner-bot-options">
        <label>
          Напомнить о переходе за
          <select value={settings.switchLeadMinutes} onChange={(event) => update({ switchLeadMinutes: Number(event.target.value) })}>
            <option value={1}>1 мин</option><option value={5}>5 мин</option><option value={10}>10 мин</option><option value={15}>15 мин</option>
          </select>
        </label>
        <label>
          Предупреждать о перерасходе после
          <select value={settings.overrunPercent} onChange={(event) => update({ overrunPercent: Number(event.target.value) })}>
            <option value={0}>оценки</option><option value={10}>+10%</option><option value={20}>+20%</option><option value={30}>+30%</option><option value={50}>+50%</option>
          </select>
        </label>
      </div>
      {runs.length > 0 && (
        <div className="planner-bot-history">
          <strong>Последние действия</strong>
          {runs.map((run) => <small key={run.key}>{new Date(run.time).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {run.message}</small>)}
        </div>
      )}
    </section>
  );
}
