/**
 * What every member of a big group would otherwise recount on each chat list
 * load: the group's ticks, how many are in it and a few names. Working these
 * out reads every member row, so thousands of members loading their lists was
 * chat's biggest database cost. A big group's answer is read once and shared
 * for a moment; a small group's is read every time.
 */
import { cacheTags, createCache, isCachingEnabled } from "@veolms/api-core";
import type { DatabaseExecutor as Executor } from "@veolms/database";

/**
 * Only groups with at least this many active members are shared. In a smaller
 * one people watch the ticks and the member list change as it happens, and
 * reading it is cheap; in one this big, half a minute's delay is not seen.
 */
export const SHARED_GROUP_MIN_MEMBERS = 200;
const SHARED_MS = 30_000;

export interface GroupPosition {
  room_id: string;
  delivered: string;
  read: string;
  members: string;
}

/**
 * Groups seen to be big, so one is recognised before it is read. Only a hint,
 * corrected by every read: it needs no time limit and no word from other
 * processes, so it is not a cache. Were it to end together with the answers,
 * everyone asking at that moment would read the group for themselves.
 */
const bigGroups = new Set<string>();
const MAX_BIG_GROUPS = 10_000;
const positions = createCache<GroupPosition | null>({
  name: "chat.group-positions",
  ttlMs: SHARED_MS,
  maxBytes: 1024 * 1024,
});
const counts = createCache<number>({
  name: "chat.group-member-counts",
  ttlMs: SHARED_MS,
  maxBytes: 256 * 1024,
});
const names = createCache<{ id: string; display_name: string }[]>({
  name: "chat.group-member-names",
  ttlMs: SHARED_MS,
  maxBytes: 2 * 1024 * 1024,
});

function isBig(members: number | string | undefined): boolean {
  return Number(members ?? 0) >= SHARED_GROUP_MIN_MEMBERS;
}

function noteSize(roomId: string, members: number | string | undefined) {
  if (!isBig(members)) {
    bigGroups.delete(roomId);
    return;
  }
  if (bigGroups.size >= MAX_BIG_GROUPS) bigGroups.clear();
  bigGroups.add(roomId);
}

/** Never with caches off: each group would be asked for on its own. */
function knownBig(roomId: string): boolean {
  return isCachingEnabled() && bigGroups.has(roomId);
}

/**
 * `load` for many groups, asking the database once for all those not known to
 * be big. A transaction always reads: it may hold changes of its own.
 */
export async function sharedGroupPositions(
  db: Executor,
  roomIds: readonly string[],
  load: (roomIds: readonly string[]) => Promise<GroupPosition[]>,
): Promise<GroupPosition[]> {
  if (db.isTransaction) return load(roomIds);
  const big: string[] = [];
  const rest: string[] = [];
  for (const roomId of new Set(roomIds)) {
    (knownBig(roomId) ? big : rest).push(roomId);
  }
  const [shared, fresh] = await Promise.all([
    Promise.all(
      big.map((roomId) =>
        positions.fetch(
          roomId,
          async () => {
            const [row] = await load([roomId]);
            noteSize(roomId, row?.members);
            return row ?? null;
          },
          { keepIf: (row) => isBig(row?.members) },
        ),
      ),
    ),
    rest.length > 0 ? load(rest) : [],
  ]);
  for (const row of fresh) {
    if (!isBig(row.members)) continue;
    noteSize(row.room_id, row.members);
    positions.set(row.room_id, row);
  }
  return [...shared.filter((row) => row !== null), ...fresh];
}

export async function sharedMemberCount(
  db: Executor,
  roomId: string,
  load: () => Promise<number>,
): Promise<number> {
  if (db.isTransaction) return load();
  const read = async () => {
    const members = await load();
    noteSize(roomId, members);
    return members;
  };
  // Not known to be big: this caller's own read, not one already under way,
  // so a small group's count is never from before they asked.
  if (!knownBig(roomId)) {
    const members = await read();
    if (isBig(members)) counts.set(roomId, members);
    return members;
  }
  return counts.fetch(roomId, read, { keepIf: isBig });
}

/** A few names cannot tell the group's size: shared once it is known big. */
export async function sharedMemberNames(
  db: Executor,
  roomId: string,
  limit: number,
  load: () => Promise<{ id: string; display_name: string }[]>,
): Promise<{ id: string; display_name: string }[]> {
  if (db.isTransaction || !knownBig(roomId)) return load();
  return names.fetch(`${roomId}:${limit}`, load, {
    // A person renamed or deleted leaves the shared list at once.
    tagsOf: (rows) => rows.map((row) => cacheTags.user(row.id)),
  });
}
