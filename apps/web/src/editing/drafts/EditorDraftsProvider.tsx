import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuthStore } from "../../store/auth.store";
import { listForPage, storageUnavailable } from "./draftDb";
import {
  onWriteFailing,
  remove,
  stage,
  takeLeft,
  throwAway,
} from "./draftWriter";
import { decideRestore, newestPerPath } from "./restoreDecision";
import {
  claimPage,
  EARLIER_SUFFIX,
  holdTabLock,
  isTabAlive,
  ownerTab,
  releasePage,
  tabId,
} from "./tabLock";
import {
  earlierKey,
  keptKey,
  NEW_COURSE,
  NO_LESSON,
  type KeptRecord,
} from "./types";

export type KeptAnswer = "open" | "kept" | "discarded";

/** Waits before each new try at reading what is kept, after one that failed. */
const READ_RETRY_MS = [300, 900, 2_000];

/** A value an editor owns on this page, as `useKeptValue` registers it. */
export interface KeptOwner {
  label: string;
  server: () => unknown;
  stamp: () => unknown;
  apply: (value: unknown) => void;
}

/** One place a value lives: its lesson (or `-`) and its path. */
export const slotOf = (lessonId: string, path: string) => `${lessonId}|${path}`;

export interface EditorDraftsContextValue {
  page: "course" | "lesson";
  userId: string;
  courseId: string;
  lessonId: string | null;
  /** The kept records are loaded and sorted. */
  ready: boolean;
  /**
   * What was kept could not be read, or writing it fails now (or this
   * browser has no storage for it): editing goes on, but changes are not
   * kept on this computer.
   */
  unavailable: boolean;
  answer: KeptAnswer;
  /** Another open tab has this page too. */
  otherTab: boolean;
  /** Records from closed tabs not yet matched to an editor on screen. */
  pending: ReadonlyMap<string, KeptRecord>;
  /** Slots put back on screen from a kept record. */
  restored: ReadonlySet<string>;
  /** Slots someone saved over since: offered, not applied. */
  clashes: ReadonlyMap<string, KeptRecord>;
  /** When the newest kept change being offered was made. */
  offeredAt: number | null;
  /** Words for each offered slot ("Description", "Question 3"). */
  labels: ReadonlyMap<string, string>;
  /**
   * Course page: kept work of lessons that only their own Edit lesson page
   * shows (notes, quizzes, labs).
   */
  elsewhere: readonly KeptRecord[];
  /**
   * Deletes kept records for good; `thrownAway`: by the person's own choice
   * (Discard on a line of the notice), not because they were saved already.
   */
  forget(records: readonly KeptRecord[], thrownAway?: boolean): void;
  /**
   * Re-addresses a record not yet put back to another path of the same page
   * (a question copied under a new id). It stays offered, and is put back
   * and held for Keep like any other once that path's editor opens.
   */
  moveKept(
    record: KeptRecord,
    to: Pick<KeptRecord, "path" | "label" | "value" | "base" | "trail">,
  ): void;
  /**
   * Moves kept records whose lesson or section is gone off the restore
   * offer, to a "was deleted" line with Discard.
   */
  setAside(records: readonly KeptRecord[]): void;
  keyOf(lessonId: string, path: string): string;
  /** The base the unsaved change of a slot started from. */
  bases: Map<string, unknown>;
  register(slot: string, owner: KeptOwner): () => void;
  /**
   * Matches a slot's kept record to the server's value, once. `typedOver`:
   * the editor already shows typing the server does not have; a kept record
   * is then never put over it (it stays kept, for the next time).
   */
  resolve(
    slot: string,
    server: unknown,
    stamp: unknown,
    typedOver?: boolean,
  ): KeptRecord | null;
  keep(): void;
  discard(): void;
  useMine(): void;
  /** Deletes these clashing records: the ones the person was shown. */
  keepTheirs(shown: readonly KeptRecord[]): void;
}

const EditorDraftsContext = createContext<EditorDraftsContextValue | null>(
  null,
);

export function useEditorDrafts(): EditorDraftsContextValue | null {
  return useContext(EditorDraftsContext);
}

export interface EditorDraftsProviderProps {
  page: "course" | "lesson";
  /** The course's id, or `"new"` on the page that creates one. */
  courseId: string;
  /** The lesson page's lesson. */
  lessonId?: string | null;
  /**
   * Drafts an older version kept elsewhere (localStorage), turned into
   * records once and removed from there. Their `base` is `LEGACY_BASE`: never
   * put back silently, always offered.
   */
  legacy?: (userId: string) => KeptRecord[];
  children: ReactNode;
}

/**
 * Keeps every unsaved value of an editor page on this computer and offers
 * it back when the page opens again (see `useKeptValue`). Records written
 * by tabs that are still open are left to them.
 */
export function EditorDraftsProvider({
  page,
  courseId,
  lessonId = null,
  legacy,
  children,
}: EditorDraftsProviderProps) {
  const legacyRef = useRef(legacy);
  legacyRef.current = legacy;
  const userId = useAuthStore((state) => state.user?.id) ?? null;
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  // A write that fails is retried; until one succeeds nothing new is kept.
  const [writeFailed, setWriteFailed] = useState(false);
  useEffect(() => onWriteFailing(setWriteFailed), []);
  const unavailable = readFailed || writeFailed;
  const pageKey = `${courseId}|${lessonId ?? NO_LESSON}`;
  // Ready only for the page now shown: the Edit course page keeps its
  // provider when its course changes.
  const ready = loadedFor === pageKey;
  /** Records this tab wrote before this page opened are from its last visit. */
  const [mountedAt] = useState(() => Date.now());
  const [answer, setAnswer] = useState<KeptAnswer>("kept");
  const [otherTab, setOtherTab] = useState(false);
  const [pending, setPending] = useState<ReadonlyMap<string, KeptRecord>>(
    () => new Map(),
  );
  const pendingRef = useRef(pending);
  const [restored, setRestored] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // Read in the same turn it is changed: a second slot settling before the
  // next render must see the first one's restore (see settleAnswer).
  const restoredRef = useRef(restored);
  const changeRestored = useCallback((next: ReadonlySet<string>) => {
    restoredRef.current = next;
    setRestored(next);
  }, []);
  const [clashes, setClashes] = useState<ReadonlyMap<string, KeptRecord>>(
    () => new Map(),
  );
  const [offeredAt, setOfferedAt] = useState<number | null>(null);
  const [labels, setLabels] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [elsewhere, setElsewhere] = useState<readonly KeptRecord[]>([]);
  const owners = useRef(new Map<string, KeptOwner>());
  /**
   * Keys of other closed tabs' records of the same slot that this visit left
   * stored because they say something else than the newest: Discard of
   * the slot takes them with it.
   */
  const retained = useRef(new Map<string, string[]>());
  const bases = useRef(new Map<string, unknown>()).current;

  const keyOf = useCallback(
    (slotLesson: string, path: string) =>
      keptKey(userId ?? "", courseId, slotLesson, path, tabId),
    [courseId, userId],
  );

  // Load what is kept for this page, from tabs that are gone.
  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    setLoadedFor(null);
    setReadFailed(false);
    // The page changed (another course): what the last page restored or
    // found clashing is not this page's, and "Use mine" must not carry it over.
    if (restoredRef.current.size > 0) changeRestored(new Set());
    setClashes((previous) => (previous.size > 0 ? new Map() : previous));
    const pageName = `${userId}:${courseId}:${lessonId ?? NO_LESSON}`;
    // Two tabs each making a new course are two courses.
    const claims = courseId !== NEW_COURSE;
    const claim = claims ? claimPage(pageName) : Promise.resolve(true);
    void (async () => {
      void holdTabLock();
      await takeLeft();
      const read = () =>
        listForPage(userId, courseId, page === "lesson" ? lessonId : null);
      const [mine, first] = await Promise.all([claim, read()]);
      // A read that failed is not an empty page: tried again a few times,
      // and only then is the page let open without what was kept.
      let found = first;
      for (const wait of READ_RETRY_MS) {
        if (found || cancelled || storageUnavailable()) break;
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (!cancelled) found = await read();
      }
      const records = found ?? [];
      const alive = await Promise.all(
        records.map((record) => isTabAlive(record.tabId)),
      );
      if (cancelled) return;
      setReadFailed(found === null);
      const moved = legacyRef.current?.(userId) ?? [];
      for (const record of moved) stage(record);
      const fromClosedTabs = [
        ...records.filter((record, index) =>
          ownerTab(record.tabId) === tabId
            ? // Left inside the app and come back: offered too.
              record.updatedAt < mountedAt
            : !alive[index],
        ),
        ...moved,
      ];
      const slottedRecords = fromClosedTabs.map((record) => ({
        ...record,
        // Newest per slot: the same path in two lessons is two values.
        path: slotOf(record.lessonId, record.path),
      }));
      const { keep, older } = newestPerPath(slottedRecords);
      // Copies that say the same go; another tab's different text stays kept.
      for (const record of older) remove(record.key);
      const settled = new Set([...keep, ...older].map((record) => record.key));
      retained.current = new Map();
      for (const record of slottedRecords) {
        if (settled.has(record.key)) continue;
        retained.current.set(record.path, [
          ...(retained.current.get(record.path) ?? []),
          record.key,
        ]);
      }
      const next = new Map<string, KeptRecord>();
      const away: KeptRecord[] = [];
      const words = new Map<string, string>();
      for (const slotted of keep) {
        const record = {
          ...slotted,
          path: slotted.path.slice(slotted.lessonId.length + 1),
        };
        // The course page shows a lesson's own fields on its card; the
        // rest of a lesson's work is offered on that lesson's page.
        if (
          page === "course" &&
          record.lessonId !== NO_LESSON &&
          !record.path.startsWith("lesson.")
        ) {
          away.push(record);
          continue;
        }
        next.set(slotted.path, record);
        words.set(slotted.path, record.label);
      }
      const offered = keep.filter((record) => next.has(record.path));
      pendingRef.current = next;
      setPending(next);
      setOtherTab(!mine);
      setLabels(words);
      setElsewhere(away);
      setOfferedAt(
        offered.length
          ? Math.max(...offered.map((record) => record.updatedAt))
          : null,
      );
      setAnswer(offered.length ? "open" : "kept");
      setLoadedFor(`${courseId}|${lessonId ?? NO_LESSON}`);
    })();
    return () => {
      cancelled = true;
      if (claims) releasePage(pageName);
    };
  }, [changeRestored, courseId, lessonId, mountedAt, page, userId]);

  // The course page made its course: what was kept under "new" now lives
  // under the course's id (each editor writes it again there).
  const previousCourse = useRef(courseId);
  useEffect(() => {
    const before = previousCourse.current;
    previousCourse.current = courseId;
    if (before !== NEW_COURSE || courseId === NEW_COURSE || !userId) return;
    for (const slot of owners.current.keys()) {
      const [slotLesson, ...rest] = slot.split("|");
      remove(
        keptKey(userId, NEW_COURSE, slotLesson!, rest.join("|"), tabId),
        false,
      );
    }
  }, [courseId, userId]);

  const takePending = useCallback((slot: string) => {
    const record = pendingRef.current.get(slot);
    if (!record) return null;
    const next = new Map(pendingRef.current);
    next.delete(slot);
    pendingRef.current = next;
    setPending(next);
    return record;
  }, []);

  const answerRef = useRef(answer);
  answerRef.current = answer;

  const clashesRef = useRef(clashes);
  clashesRef.current = clashes;

  /**
   * Nothing left to put back (the rest was already saved, clashes, or set
   * aside): the restore line goes, and editors stop holding their values.
   */
  const settleAnswer = useCallback(() => {
    if (pendingRef.current.size === 0 && restoredRef.current.size === 0)
      setAnswer((previous) => (previous === "open" ? "kept" : previous));
  }, []);

  const resolve = useCallback(
    (
      slot: string,
      server: unknown,
      stamp: unknown,
      typedOver = false,
    ): KeptRecord | null => {
      const record = takePending(slot);
      if (!record) return null;
      const outcome = decideRestore(record, server, stamp);
      if (outcome === "saved") {
        remove(record.key);
        settleAnswer();
        return null;
      }
      if (outcome === "clash") {
        setClashes((previous) => new Map(previous).set(slot, record));
        settleAnswer();
        return null;
      }
      const own = keptKey(
        record.userId,
        record.courseId,
        record.lessonId,
        record.path,
        tabId,
      );
      if (typedOver) {
        // Typed in while this loaded: the kept text is not put over the
        // typing. It stays stored and comes up when the page opens again.
        // This tab's own key is about to hold the typing, so a record kept
        // under it moves aside first: one such copy per field, the next
        // replaces it, and a save of the field drops it.
        if (record.key === own) {
          stage({
            ...record,
            key: earlierKey(
              record.userId,
              record.courseId,
              record.lessonId,
              record.path,
            ),
            tabId: `${tabId}${EARLIER_SUFFIX}`,
          });
        }
        settleAnswer();
        return null;
      }
      // Clean: this tab takes it over under its own key. When the server
      // has an earlier value of this typing, it starts from there now.
      const taken: KeptRecord =
        outcome === "own" ? { ...record, base: stamp, trail: [] } : record;
      stage({ ...taken, key: own, tabId, updatedAt: Date.now() });
      if (own !== record.key) {
        remove(record.key, false);
        // A closed tab's copy may still hold it: Discard takes that too.
        retained.current.set(slot, [
          ...(retained.current.get(slot) ?? []),
          record.key,
        ]);
      }
      bases.set(slot, taken.base);
      if (answerRef.current === "open") {
        changeRestored(new Set(restoredRef.current).add(slot));
      }
      return taken;
    },
    [bases, changeRestored, settleAnswer, takePending],
  );

  const register = useCallback((slot: string, owner: KeptOwner) => {
    owners.current.set(slot, owner);
    return () => {
      if (owners.current.get(slot) === owner) owners.current.delete(slot);
    };
  }, []);

  const keep = useCallback(() => {
    setAnswer("kept");
    changeRestored(new Set());
  }, [changeRestored]);

  const discard = useCallback(() => {
    if (!userId) return;
    // Restored values go back to the server's, and nothing kept stays.
    for (const slot of restoredRef.current) {
      const owner = owners.current.get(slot);
      owner?.apply(owner.server());
    }
    for (const record of pendingRef.current.values()) throwAway(record.key);
    // Others' different text kept next to what was offered goes too.
    for (const slot of [...restoredRef.current, ...pendingRef.current.keys()]) {
      for (const key of retained.current.get(slot) ?? []) throwAway(key);
      retained.current.delete(slot);
    }
    for (const slot of restoredRef.current) {
      const [slotLesson, ...rest] = slot.split("|");
      remove(keptKey(userId, courseId, slotLesson!, rest.join("|"), tabId));
      bases.delete(slot);
    }
    pendingRef.current = new Map();
    setPending(pendingRef.current);
    changeRestored(new Set());
    setAnswer("discarded");
  }, [bases, changeRestored, courseId, userId]);

  const useMine = useCallback(() => {
    for (const [slot, record] of clashesRef.current) {
      const owner = owners.current.get(slot);
      if (!owner) continue;
      // Put in knowingly: it starts from the version now on the server.
      bases.set(slot, owner.stamp());
      remove(record.key, false);
      owner.apply(record.value);
    }
    setClashes(new Map());
  }, [bases]);

  const forget = useCallback(
    (records: readonly KeptRecord[], thrownAway = false) => {
      for (const record of records)
        (thrownAway ? throwAway : remove)(record.key);
      const gone = new Set(records.map((record) => record.key));
      setElsewhere((previous) =>
        previous.filter((record) => !gone.has(record.key)),
      );
      const next = new Map(pendingRef.current);
      for (const [slot, record] of next)
        if (gone.has(record.key)) next.delete(slot);
      pendingRef.current = next;
      setPending(next);
      settleAnswer();
    },
    [settleAnswer],
  );

  const moveKept = useCallback(
    (
      record: KeptRecord,
      to: Pick<KeptRecord, "path" | "label" | "value" | "base" | "trail">,
    ) => {
      const from = slotOf(record.lessonId, record.path);
      if (pendingRef.current.get(from)?.key !== record.key) return;
      const moved: KeptRecord = {
        ...record,
        ...to,
        key: keptKey(
          record.userId,
          record.courseId,
          record.lessonId,
          to.path,
          record.tabId,
        ),
      };
      // Staged and removed together: they go out in one batch, the put before
      // the delete, and a failed write is queued again whole, so the old
      // copy stays until the new one is stored.
      stage(moved);
      remove(record.key, false);
      const slot = slotOf(record.lessonId, to.path);
      // Other closed tabs' different text kept for the old slot goes with it.
      const others = retained.current.get(from);
      if (others) {
        retained.current.delete(from);
        retained.current.set(slot, [
          ...(retained.current.get(slot) ?? []),
          ...others,
        ]);
      }
      const next = new Map(pendingRef.current);
      next.delete(from);
      next.set(slot, moved);
      pendingRef.current = next;
      setPending(next);
      setLabels((previous) => {
        const words = new Map(previous);
        words.delete(from);
        return words.set(slot, to.label);
      });
    },
    [],
  );

  const setAside = useCallback(
    (records: readonly KeptRecord[]) => {
      if (records.length === 0) return;
      const gone = new Set(records.map((record) => record.key));
      const next = new Map(pendingRef.current);
      for (const [slot, record] of next)
        if (gone.has(record.key)) next.delete(slot);
      pendingRef.current = next;
      setPending(next);
      setElsewhere((previous) => [
        ...previous.filter((record) => !gone.has(record.key)),
        ...records,
      ]);
      settleAnswer();
    },
    [settleAnswer],
  );

  const keepTheirs = useCallback((shown: readonly KeptRecord[]) => {
    for (const record of shown) throwAway(record.key);
    setClashes(
      (previous) =>
        new Map([...previous].filter(([, record]) => !shown.includes(record))),
    );
  }, []);

  const value = useMemo<EditorDraftsContextValue | null>(
    () =>
      userId
        ? {
            page,
            userId,
            courseId,
            lessonId,
            ready,
            unavailable,
            answer,
            otherTab,
            pending,
            restored,
            clashes,
            offeredAt,
            labels,
            elsewhere,
            forget,
            moveKept,
            setAside,
            keyOf,
            bases,
            register,
            resolve,
            keep,
            discard,
            useMine,
            keepTheirs,
          }
        : null,
    [
      answer,
      bases,
      clashes,
      courseId,
      discard,
      elsewhere,
      forget,
      moveKept,
      keep,
      keepTheirs,
      keyOf,
      labels,
      lessonId,
      offeredAt,
      otherTab,
      page,
      setAside,
      pending,
      ready,
      register,
      resolve,
      restored,
      unavailable,
      useMine,
      userId,
    ],
  );

  return (
    <EditorDraftsContext.Provider value={value}>
      {children}
    </EditorDraftsContext.Provider>
  );
}
