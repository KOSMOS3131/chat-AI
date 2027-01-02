import { request } from "../http";
import { key } from "../../database";
import { endpoint } from "../../security";
import type { Account, Board, Card, PlannerTask } from "../../types";
interface RawCard {
  id: number;
  title: string;
  description?: string;
  board_id: number;
  column_id: number;
  due_date?: string;
  state?: number;
  blocked?: boolean;
  asap?: boolean;
  responsible_id?: number | null;
  owner_id?: number;
  requester_id?: number | null;
  requester?: { id: number } | null;
  members?: { id: number; type: number }[];
  board?: { spaces?: { id: number; primary_path?: boolean }[] };
}
const base = (a: Account) => endpoint(a.kaiten).origin + "/api/v1";
const normalize = (a: Account, c: RawCard, spaceId?: number): Card => ({
  key: key(a.id, c.id),
  accountId: a.id,
  id: c.id,
  title: c.title,
  description: c.description || "",
  boardId: c.board_id,
  columnId: c.column_id,
  due: c.due_date || "",
  done: c.state === 3,
  state: c.state === 3 ? 3 : c.state === 2 ? 2 : 1,
  blocked: !!c.blocked,
  priority: c.asap ? 1 : 0,
  ownerId: c.owner_id,
  requesterId: c.requester_id ?? c.requester?.id ?? null,
  responsibleId:
    c.members?.find((member) => member.type === 2)?.id ??
    c.responsible_id ??
    null,
  participantIds:
    c.members
      ?.filter((member) => member.type === 1)
      .map((member) => member.id) ?? [],
  spaceId:
    c.board?.spaces?.find((space) => space.primary_path)?.id ??
    c.board?.spaces?.[0]?.id ??
    spaceId,
});
export type TaskRole = "any" | "responsible" | "participant";
export function isMyTask(a: Account, card: Card, role: TaskRole = "any") {
  if (card.done) return false;
  const userId = a.profile.kaitenId.trim();
  const responsible =
    a.demo ||
    (!!userId &&
      card.responsibleId != null &&
      String(card.responsibleId) === userId);
  const participant =
    !!userId && !!card.participantIds?.some((id) => String(id) === userId);
  const owner =
    !!userId && card.ownerId != null && String(card.ownerId) === userId;
  return (
    (role !== "participant" && responsible) ||
    (role !== "responsible" && participant) ||
    (role === "any" && owner)
  );
}
export function cardUrl(a: Account, card: Card, board?: Board) {
  const spaceId = card.spaceId ?? board?.spaceId;
  if (a.demo || !a.kaiten || !spaceId) return undefined;
  return endpoint(a.kaiten).origin + `/space/${spaceId}/boards/card/${card.id}`;
}
export async function currentUser(a: Account, t: string) {
  return request<{ id: number; full_name: string }>(
    base(a) + "/users/current",
    t,
  );
}
export interface KaitenUser {
  id: number;
  full_name: string;
  username: string;
}
export async function users(a: Account, t: string) {
  const result: KaitenUser[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await request<KaitenUser[]>(
      base(a) + "/users?limit=100&offset=" + offset,
      t,
    );
    result.push(...page);
    if (page.length < 100) return result;
  }
}
export async function boards(a: Account, t: string) {
  const result: Board[] = [];
  const spaces: { id: number; title: string }[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await request<{ id: number; title: string }[]>(
      base(a) + "/spaces?limit=100&offset=" + offset,
      t,
    );
    spaces.push(...page);
    if (page.length < 100) break;
  }
  const boardsBySpace = await Promise.all(
    spaces.map(async (space) => ({
      space,
      boards: await request<
        {
          id: number;
          title: string;
          columns?: { id: number; title: string }[];
        }[]
      >(base(a) + "/spaces/" + space.id + "/boards", t),
    })),
  );
  const byId = new Map<number, Board>();
  for (const { space: s, boards: bs } of boardsBySpace) {
    for (const b of bs) {
      const placement = { id: s.id, name: s.title };
      const existing = byId.get(b.id);
      if (existing) {
        if (!existing.spaces?.some((space) => space.id === s.id))
          existing.spaces?.push(placement);
        continue;
      }
      const columns =
        b.columns ||
        (await request<{ id: number; title: string }[]>(
          base(a) + "/boards/" + b.id + "/columns",
          t,
        ));
      result.push({
        key: key(a.id, b.id),
        accountId: a.id,
        id: b.id,
        name: b.title,
        spaceId: s.id,
        spaceName: s.title,
        spaces: [placement],
        columns: columns.map((c) => ({ id: c.id, name: c.title })),
      });
      byId.set(b.id, result[result.length - 1]);
    }
  }
  return result;
}
export async function cards(
  a: Account,
  t: string,
  boardId: number,
  spaceId?: number,
) {
  const result: Card[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await request<RawCard[]>(
      base(a) + "/cards?board_id=" + boardId + "&limit=100&offset=" + offset,
      t,
    );
    result.push(...page.map((c) => normalize(a, c, spaceId)));
    if (page.length < 100) return result;
  }
}
export async function card(a: Account, t: string, id: number) {
  return normalize(a, await request<RawCard>(base(a) + "/cards/" + id, t));
}
export async function myActiveCards(a: Account, t: string, userId: string) {
  return myCardsInStates(a, t, userId, "1,2");
}
export async function myCompletedCards(a: Account, t: string, userId: string) {
  return myCardsInStates(a, t, userId, "3");
}
async function myCardsInStates(
  a: Account,
  t: string,
  userId: string,
  states: string,
) {
  if (!/^\d+$/.test(userId)) return [];
  const result = new Map<number, Card>();
  await Promise.all(
    ["responsible_ids", "member_ids", "owner_ids"].map(async (filter) => {
      for (let offset = 0; ; offset += 100) {
        const page = await request<RawCard[]>(
          base(a) +
            "/cards?" +
            filter +
            "=" +
            encodeURIComponent(userId) +
            "&states=" +
            states +
            "&additional_card_fields=description&limit=100&offset=" +
            offset,
          t,
        );
        for (const raw of page) {
          const card = normalize(a, raw);
          // Kaiten's member_ids filter is authoritative when the response's
          // members array is partial or omitted the matched user.
          if (
            filter === "member_ids" &&
            !card.participantIds?.includes(Number(userId))
          ) {
            card.participantIds = [
              ...(card.participantIds ?? []),
              Number(userId),
            ];
          }
          if (filter === "responsible_ids" && card.responsibleId == null) {
            card.responsibleId = Number(userId);
          }
          if (filter === "owner_ids" && card.ownerId == null) {
            card.ownerId = Number(userId);
          }
          const responsible =
            a.demo ||
            (!!userId &&
              card.responsibleId != null &&
              String(card.responsibleId) === userId);
          const participant =
            !!userId &&
            !!card.participantIds?.some((id) => String(id) === userId);
          const owner =
            !!userId && card.ownerId != null && String(card.ownerId) === userId;
          if (responsible || participant || owner) result.set(card.id, card);
        }
        if (page.length < 100) break;
      }
    }),
  );
  return [...result.values()];
}
export async function createPlannerCard(
  a: Account,
  t: string,
  task: PlannerTask,
  board?: Board,
) {
  const raw = await request<RawCard>(base(a) + "/cards", t, "Bearer", {
    method: "POST",
    body: JSON.stringify({
      title: task.title.trim(),
      description: task.description.trim() || undefined,
      board_id: task.boardId,
      column_id: task.columnId,
      position: 2,
      external_id: "ai-chat-manager:" + task.id,
      ...(task.due ? { due_date: new Date(task.due).toISOString() } : {}),
    }),
  });
  const title = `#${raw.id} ${task.title.trim()}`;
  const numbered = await request<RawCard>(
    base(a) + "/cards/" + raw.id,
    t,
    "Bearer",
    { method: "PATCH", body: JSON.stringify({ title }) },
  );
  return normalize(a, numbered, board?.spaceId);
}
export async function updateCard(
  a: Account,
  t: string,
  id: number,
  patch: {
    title?: string;
    description?: string | null;
    due_date?: string | null;
    board_id?: number;
    column_id?: number;
    asap?: boolean;
    responsible_id?: number;
  },
) {
  const c = normalize(
    a,
    await request<RawCard>(base(a) + "/cards/" + id, t, "Bearer", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  );
  if (patch.column_id !== undefined && c.columnId !== patch.column_id) {
    throw new Error(
      `Kaiten не подтвердил перенос карточки #${id} в выбранную колонку. Проверьте карточку в Kaiten и повторите попытку.`,
    );
  }
  return c;
}

export interface KaitenTimeLog {
  id: number;
  card_id: number;
  user_id: number;
  time_spent: number;
  for_date: string;
  comment: string | null;
}

export async function timeLogs(a: Account, t: string, cardId: number) {
  return request<KaitenTimeLog[]>(
    base(a) + `/cards/${cardId}/time-logs?personal=true`,
    t,
  );
}

export async function addTimeLog(
  a: Account,
  t: string,
  cardId: number,
  input: { time_spent: number; for_date: string; comment?: string },
) {
  return request<KaitenTimeLog>(
    base(a) + `/cards/${cardId}/time-logs`,
    t,
    "Bearer",
    { method: "POST", body: JSON.stringify({ role_id: -1, ...input }) },
  );
}

export async function updateTimeLog(
  a: Account,
  t: string,
  cardId: number,
  logId: number,
  input: {
    time_spent: number;
    for_date: string;
    comment?: string | null;
    role_id?: number;
  },
) {
  return request<KaitenTimeLog>(
    base(a) + `/cards/${cardId}/time-logs/${logId}`,
    t,
    "Bearer",
    { method: "PATCH", body: JSON.stringify({ role_id: -1, ...input }) },
  );
}

export async function deleteTimeLog(
  a: Account,
  t: string,
  cardId: number,
  logId: number,
) {
  return request<void>(
    base(a) + `/cards/${cardId}/time-logs/${logId}`,
    t,
    "Bearer",
    { method: "DELETE" },
  );
}
export interface KaitenComment {
  id: number;
  text: string;
  author_name?: string | null;
  created?: string | null;
}
export async function comments(a: Account, t: string, id: number) {
  const result: KaitenComment[] = [];
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const page = await request<KaitenComment[]>(
      base(a) + `/cards/${id}/comments?limit=${limit}&offset=${offset}`,
      t,
    );
    result.push(...page);
    if (page.length < limit) return result;
  }
}
export async function addComment(
  a: Account,
  t: string,
  id: number,
  text: string,
) {
  return request(base(a) + "/cards/" + id + "/comments", t, "Bearer", {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}
