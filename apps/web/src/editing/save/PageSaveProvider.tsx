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
import { useEditorDrafts } from "../drafts";
import { useTabHistoryInternals } from "../history";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";
import { SaveDeletesDialog, type SaveQuestion } from "./SaveDeletesDialog";
import { placesOf } from "./usesLines";
import type {
  ChangeGroup,
  DeleteQuestion,
  PageSave,
  PageSaveState,
  PendingDelete,
  PendingRename,
  RenameLine,
  RenamePlaces,
  SaveFailure,
  SaveOutcome,
  SaveResult,
  SaveScope,
} from "./types";

/** A value changed on the page and not saved, shared by every editor of it. */
export interface PendingEntry {
  value: unknown;
  /** Earlier values since the server's (see `KeptRecord.trail`). */
  trail: unknown[];
}

/** What the editors of a slot last rendered with. */
export interface SlotFacts {
  path: string;
  lessonId: string;
  label: string;
  server: unknown;
  drafts: ReturnType<typeof useEditorDrafts>;
}

export interface PendingValues {
  get(slot: string): PendingEntry | undefined;
  /** `undefined` forgets the slot: it shows the server's value again. */
  set(slot: string, entry: PendingEntry | undefined): void;
  subscribe(slot: string, listener: () => void): () => void;
  facts(slot: string): SlotFacts | undefined;
  setFacts(slot: string, facts: SlotFacts): void;
  /**
   * One hold per editor of a slot: the first runs `start`, the last one let
   * go runs what `start` returned. Whatever is mounted, the slot is known
   * once.
   */
  hold(slot: string, start: () => () => void): () => void;
}

export function createPendingValues(): PendingValues {
  const entries = new Map<string, PendingEntry>();
  const listeners = new Map<string, Set<() => void>>();
  const facts = new Map<string, SlotFacts>();
  const holds = new Map<string, { count: number; stop: () => void }>();
  return {
    get: (slot) => entries.get(slot),
    facts: (slot) => facts.get(slot),
    setFacts(slot, next) {
      facts.set(slot, next);
    },
    hold(slot, start) {
      const held = holds.get(slot);
      if (held) held.count += 1;
      else holds.set(slot, { count: 1, stop: start() });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const current = holds.get(slot);
        if (!current) return;
        current.count -= 1;
        if (current.count > 0) return;
        holds.delete(slot);
        current.stop();
      };
    },
    set(slot, entry) {
      if (entry) entries.set(slot, entry);
      else if (!entries.delete(slot)) return;
      for (const listener of listeners.get(slot) ?? []) listener();
    },
    subscribe(slot, listener) {
      const forSlot = listeners.get(slot) ?? new Set();
      forSlot.add(listener);
      listeners.set(slot, forSlot);
      return () => {
        forSlot.delete(listener);
        if (forSlot.size === 0) listeners.delete(slot);
      };
    },
  };
}

/** What `useChangeGroup` and `usePendingValue` reach; never changes. */
interface PageSaveInternals {
  setGroup(owner: object, group: ChangeGroup): void;
  dropGroup(owner: object, id: string): void;
  pendingValues: PendingValues;
  requestReload: () => void;
}

const PageSaveContext = createContext<PageSave | null>(null);
const PageSaveInternalsContext = createContext<PageSaveInternals | null>(null);
/** True from Reload until the page goes (or a leave warning keeps it). */
const PageSaveReloadingContext = createContext(false);

/** Reload was pressed: the leave question and warning stand aside. */
export function usePageSaveReloading(): boolean {
  return useContext(PageSaveReloadingContext);
}

export function usePageSaveInternals(): PageSaveInternals | null {
  return useContext(PageSaveInternalsContext);
}

function outsideProvider(): never {
  throw new Error("This needs a PageSaveProvider around the page.");
}

/** Outside an editor page: nothing registers, so there is nothing to save. */
const NO_PAGE: PageSave = {
  page: "lesson",
  state: { kind: "saved" },
  count: 0,
  queuedDeletes: new Set(),
  asking: false,
  goToPart: () => {},
  save: () => Promise.resolve(true),
  saveResult: () => Promise.resolve("saved"),
  queueDelete: outsideProvider,
  cancelDelete: outsideProvider,
  askDelete: outsideProvider,
  // A name there saves by itself: there is no Save to ask at.
  queueRename: () => {},
};

export function usePageSave(): PageSave {
  return useContext(PageSaveContext) ?? NO_PAGE;
}

/** "2 changes not saved: Selling price is above the original price." */
function notSavedLine(count: number, problem: string): string {
  return `${count} ${count === 1 ? "change" : "changes"} not saved: ${problem}`;
}

async function attempt(send: () => Promise<SaveOutcome>): Promise<SaveOutcome> {
  try {
    return await send();
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Error && error.message
          ? error.message
          : "Something went wrong.",
    };
  }
}

/** Two saves with the same key send the same things. */
function scopeKey(scope?: SaveScope): string {
  if (!scope) return "*";
  const sorted = (ids?: string[]) => [...(ids ?? [])].sort();
  return JSON.stringify([sorted(scope.groups), sorted(scope.deletes)]);
}

/** The change group that sends a rename. */
function renameGroup(rename: PendingRename): string {
  return rename.group ?? rename.id;
}

/**
 * Where each rename shows. One shown nowhere else is not asked about; one
 * whose check failed is asked with "Couldn't check where it shows."
 */
async function shownRenames(
  renames: readonly PendingRename[],
): Promise<RenameLine[]> {
  const places = await Promise.all(
    renames.map((rename) =>
      Promise.resolve()
        .then(() => rename.shownIn())
        .then(
          (shown): RenamePlaces | null =>
            typeof shown === "number" ? { notes: shown } : shown,
          () => null,
        ),
    ),
  );
  return renames.flatMap((rename, index) => {
    const shownIn = places[index] ?? null;
    if (shownIn !== null && placesOf(shownIn) === "") return [];
    return [{ id: rename.id, from: rename.from, to: rename.to, shownIn }];
  });
}

/** Answers the question open now. */
type Answer = (yes: boolean) => void;

export interface PageSaveProviderProps {
  page: "lesson" | "course";
  goToPart: (part: string) => void;
  children: ReactNode;
}

/**
 * One Save for an editor page: every part registers its changes
 * (`useChangeGroup`), deletes wait for Save after being asked once
 * (`askDelete`, `queueDelete`), and Save sends them all, changes first.
 * Sits inside `EditorDraftsProvider`.
 */
export function PageSaveProvider({
  page,
  goToPart,
  children,
}: PageSaveProviderProps) {
  const drafts = useEditorDrafts();
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const goToPartRef = useRef(goToPart);
  goToPartRef.current = goToPart;

  /**
   * Each id's group as every component registering it last rendered it;
   * `latest` is the one registered most recently, and the one Save uses.
   */
  const groups = useRef(
    new Map<string, { byOwner: Map<object, ChangeGroup>; latest: object }>(),
  );
  const groupOf = useCallback((id: string) => {
    const entry = groups.current.get(id);
    return entry?.byOwner.get(entry.latest);
  }, []);
  const [groupCount, setGroupCount] = useState(0);
  const [notKept, setNotKept] = useState(false);
  const [failures, setFailures] = useState<SaveFailure[]>([]);
  /**
   * A failure whose group has nothing unsaved now (an upload that ended,
   * a change undone), or whose delete no longer waits, is no longer true.
   */
  const pruneFailures = useCallback(
    (waiting: readonly PendingDelete[]) =>
      setFailures((current) => {
        const still = current.filter((failure) =>
          failure.groupId !== undefined
            ? (groupOf(failure.groupId)?.unsaved.length ?? 0) > 0
            : failure.deleteKey !== undefined
              ? waiting.some((pending) => pending.key === failure.deleteKey)
              : true,
        );
        return still.length === current.length ? current : still;
      }),
    [groupOf],
  );

  const deletesRef = useRef<readonly PendingDelete[]>([]);
  const [deletes, setDeletesState] = useState<readonly PendingDelete[]>([]);
  const setDeletes = useCallback(
    (next: readonly PendingDelete[]) => {
      deletesRef.current = next;
      setDeletesState(next);
      pruneFailures(next);
    },
    [pruneFailures],
  );
  const recount = useCallback(() => {
    let total = 0;
    let anyNotKept = false;
    for (const id of groups.current.keys()) {
      const group = groupOf(id);
      total += group?.unsaved.length ?? 0;
      anyNotKept ||= group?.notKept ?? false;
    }
    setGroupCount(total);
    setNotKept(anyNotKept);
    pruneFailures(deletesRef.current);
  }, [groupOf, pruneFailures]);

  const [saving, setSaving] = useState(false);
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    if (!reloading) return undefined;
    window.location.reload();
    // Still here a moment later: another leave warning kept the page (a
    // video uploading), so the leave question and warning come back.
    const stillHere = window.setTimeout(() => setReloading(false), 1000);
    const onShow = () => setReloading(false);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.clearTimeout(stillHere);
      window.removeEventListener("pageshow", onShow);
    };
  }, [reloading]);
  const requestReload = useCallback(() => setReloading(true), []);
  const running = useRef<{ key: string; run: Promise<SaveResult> } | null>(
    null,
  );
  const waitingSaves = useRef(new Map<string, Promise<SaveResult>>());
  const saveTail = useRef<Promise<unknown>>(Promise.resolve());

  const deleteAsk = useRef<Answer | null>(null);
  const [deleteQuestion, setDeleteQuestion] = useState<DeleteQuestion | null>(
    null,
  );
  const saveAsk = useRef<Answer | null>(null);
  const [saveQuestion, setSaveQuestion] = useState<SaveQuestion | null>(null);
  /** Renames others show, by id, in the order first made. */
  const renames = useRef(new Map<string, PendingRename>());
  const historyInternals = useTabHistoryInternals();
  /**
   * Saved-delete steps whose Undo runs this page's handlers: once the page
   * is gone, Undo uses each step's data instead.
   */
  const promotedSteps = useRef(new Set<string>());
  useEffect(() => {
    const ids = promotedSteps.current;
    return () => {
      historyInternals?.dropLive([...ids], true);
      ids.clear();
    };
  }, [historyInternals]);

  const answerDelete = useCallback((yes: boolean) => {
    const asked = deleteAsk.current;
    deleteAsk.current = null;
    setDeleteQuestion(null);
    asked?.(yes);
  }, []);
  const answerSave = useCallback((yes: boolean) => {
    const asked = saveAsk.current;
    saveAsk.current = null;
    setSaveQuestion(null);
    asked?.(yes);
  }, []);

  // A question left open when the page goes is a Cancel.
  useEffect(
    () => () => {
      deleteAsk.current?.(false);
      saveAsk.current?.(false);
    },
    [],
  );

  const askDelete = useCallback(
    (question: DeleteQuestion) =>
      new Promise<boolean>((resolve) => {
        deleteAsk.current?.(false);
        deleteAsk.current = resolve;
        setDeleteQuestion(question);
      }),
    [],
  );

  const askSave = useCallback(
    (question: SaveQuestion) =>
      new Promise<boolean>((resolve) => {
        saveAsk.current?.(false);
        saveAsk.current = resolve;
        setSaveQuestion(question);
      }),
    [],
  );

  const queueRename = useCallback((rename: PendingRename) => {
    // The caller's `from` is the server's name now, so a rename made again
    // while Save runs keeps the right one.
    if (rename.to === rename.from) renames.current.delete(rename.id);
    else renames.current.set(rename.id, rename);
  }, []);

  const queueDelete = useCallback(
    (pending: PendingDelete) => {
      const current = deletesRef.current;
      const at = current.findIndex((queued) => queued.key === pending.key);
      setDeletes(
        at === -1
          ? [...current, pending]
          : current.map((queued, index) => (index === at ? pending : queued)),
      );
    },
    [setDeletes],
  );

  /** Deletes Save is sending now: too late to take back. */
  const sendingDeletes = useRef(new Set<string>());
  const cancelDelete = useCallback(
    (key: string) => {
      if (sendingDeletes.current.has(key)) return false;
      const found = deletesRef.current.find((queued) => queued.key === key);
      if (!found) return false;
      setDeletes(deletesRef.current.filter((queued) => queued !== found));
      found.bringBack();
      return true;
    },
    [setDeletes],
  );

  const runSave = useCallback(
    async (scope?: SaveScope): Promise<SaveResult> => {
      const inScope = (ids: string[] | undefined, id: string) =>
        scope === undefined || (ids?.includes(id) ?? false);
      const changed = [...groups.current.keys()]
        .flatMap((id) => groupOf(id) ?? [])
        .filter(
          (group) =>
            group.unsaved.length > 0 && inScope(scope?.groups, group.id),
        );
      const blocked = changed.filter((group) => group.problem !== null);
      const planned = changed
        .filter((group) => group.problem === null)
        .sort((a, b) => a.order - b.order);
      const waiting = deletesRef.current.filter((pending) =>
        inScope(scope?.deletes, pending.key),
      );
      if (changed.length === 0 && waiting.length === 0) return "saved";
      // Renames whose group sends something now. A blocked group, or one
      // whose editor is gone, sends nothing: its rename is not asked about.
      const changedIds = new Set(planned.map((group) => group.id));
      const renamed = [...renames.current.values()].filter((rename) => {
        const group = renameGroup(rename);
        return inScope(scope?.groups, group) && changedIds.has(group);
      });
      // "Saving…" from the click on, while renames are checked too.
      setSaving(true);
      let shown: Awaited<ReturnType<typeof shownRenames>>;
      try {
        shown = await shownRenames(renamed);
      } catch (error) {
        setSaving(false);
        throw error;
      }
      if (waiting.length > 0 || shown.length > 0) {
        // The question is open: nothing is being saved until it is answered.
        setSaving(false);
        if (!(await askSave({ deletes: waiting, renames: shown })))
          return "cancelled";
        setSaving(true);
      }

      // Saving answers an open restore notice: the put-back work is kept.
      const currentDrafts = draftsRef.current;
      if (currentDrafts?.answer === "open") currentDrafts.keep();

      const failed: SaveFailure[] = blocked.map((group) => ({
        label: group.label,
        groupId: group.id,
        reason: notSavedLine(group.unsaved.length, group.problem ?? ""),
      }));
      const unsent = new Set(blocked.map((group) => group.id));
      let elsewhere = false;
      setFailures([]);
      setSaving(true);
      try {
        for (const { id } of planned) {
          // Its latest render's save: what is on screen now.
          const group = groupOf(id);
          if (!group) continue;
          const outcome = await attempt(() => group.save());
          if (outcome.ok) continue;
          unsent.add(group.id);
          failed.push({
            label: group.label,
            reason: outcome.reason,
            groupId: group.id,
          });
          if (outcome.changedElsewhere) elsewhere = true;
        }
        for (const { key } of waiting) {
          // Brought back (or asked again) while the changes saved.
          const pending = deletesRef.current.find(
            (queued) => queued.key === key,
          );
          if (!pending) continue;
          sendingDeletes.current.add(pending.key);
          const outcome = await attempt(() => pending.send()).finally(() =>
            sendingDeletes.current.delete(pending.key),
          );
          if (outcome.ok) {
            setDeletes(
              deletesRef.current.filter((queued) => queued !== pending),
            );
            const promoted = historyInternals?.promotePendingDelete(
              pending.key,
              {
                restore: pending.restoreSaved,
                remove: pending.send,
                action: pending.serverAction?.(),
                actionOf: pending.serverAction,
              },
            );
            if (promoted) promotedSteps.current.add(promoted);
            continue;
          }
          failed.push({
            label: pending.label,
            reason: outcome.reason,
            deleteKey: pending.key,
          });
          if (outcome.changedElsewhere) elsewhere = true;
        }
      } finally {
        setSaving(false);
      }
      // A rename its group sent is saved: nothing is left to ask. One
      // changed again while saving stays, now from the name just sent.
      for (const rename of renamed) {
        if (unsent.has(renameGroup(rename))) continue;
        const now = renames.current.get(rename.id);
        if (!now) continue;
        if (now === rename || now.to === rename.to) {
          renames.current.delete(rename.id);
        } else {
          renames.current.set(rename.id, { ...now, from: rename.to });
        }
      }
      setFailures(failed);
      if (elsewhere) setChangedElsewhere(true);
      return failed.length === 0 ? "saved" : "failed";
    },
    [askSave, groupOf, historyInternals, setDeletes],
  );

  const saveResult = useCallback(
    (scope?: SaveScope) => {
      // One save at a time. A second one of the same scope joins the one
      // running (or waiting); another scope waits its turn.
      const key = scopeKey(scope);
      if (running.current?.key === key) return running.current.run;
      const waiting = waitingSaves.current.get(key);
      if (waiting) return waiting;
      const start = () => {
        waitingSaves.current.delete(key);
        const run = runSave(scope);
        running.current = { key, run };
        return run.finally(() => {
          if (running.current?.run === run) running.current = null;
        });
      };
      const turn = saveTail.current.then(start, start);
      waitingSaves.current.set(key, turn);
      saveTail.current = turn.catch(() => "failed");
      return turn;
    },
    [runSave],
  );
  const save = useCallback(
    async (scope?: SaveScope) => (await saveResult(scope)) === "saved",
    [saveResult],
  );

  const [pendingValues] = useState(createPendingValues);
  const internals = useMemo<PageSaveInternals>(
    () => ({
      setGroup(owner, group) {
        const entry = groups.current.get(group.id);
        if (entry) {
          entry.byOwner.set(owner, group);
          entry.latest = owner;
        } else {
          groups.current.set(group.id, {
            byOwner: new Map([[owner, group]]),
            latest: owner,
          });
        }
        recount();
      },
      dropGroup(owner, id) {
        const entry = groups.current.get(id);
        if (!entry?.byOwner.delete(owner)) return;
        // Still registered elsewhere: the one left is used from now on.
        const left = [...entry.byOwner.keys()].at(-1);
        if (left) entry.latest = left;
        else groups.current.delete(id);
        recount();
      },
      pendingValues,
      requestReload,
    }),
    [pendingValues, recount, requestReload],
  );

  const count = groupCount + deletes.length;
  const queuedDeletes = useMemo(
    () => new Set(deletes.map((pending) => pending.key)),
    [deletes],
  );
  // Nothing left unsaved: the last failures no longer apply.
  if (count === 0 && failures.length > 0) setFailures([]);

  const state = useMemo<PageSaveState>(() => {
    if (saving) return { kind: "saving" };
    if (changedElsewhere) return { kind: "changedElsewhere" };
    if (count > 0 && failures.length > 0)
      return { kind: "failed", failures, count };
    if (count > 0) return { kind: "unsaved", count };
    return { kind: notKept ? "notKept" : "saved" };
  }, [changedElsewhere, count, failures, notKept, saving]);

  const showPart = useCallback((part: string) => goToPartRef.current(part), []);
  const asking = deleteQuestion !== null || saveQuestion !== null;
  const askingRef = useRef(asking);
  askingRef.current = asking;

  useEffect(() => {
    if (!historyInternals) return undefined;
    return historyInternals.registerActiveSave({
      save: () => save(),
      isAsking: () => askingRef.current,
      cancelDelete: (key) => cancelDelete(key),
      isSendingDelete: (key) => sendingDeletes.current.has(key),
    });
  }, [cancelDelete, historyInternals, save]);

  const value = useMemo<PageSave>(
    () => ({
      page,
      state,
      count,
      queuedDeletes,
      asking,
      goToPart: showPart,
      save,
      saveResult,
      queueDelete,
      cancelDelete,
      askDelete,
      queueRename,
    }),
    [
      askDelete,
      asking,
      cancelDelete,
      count,
      page,
      queueDelete,
      queuedDeletes,
      queueRename,
      save,
      saveResult,
      showPart,
      state,
    ],
  );

  return (
    <PageSaveInternalsContext.Provider value={internals}>
      <PageSaveReloadingContext.Provider value={reloading}>
        <PageSaveContext.Provider value={value}>
          {children}
          <DeleteConfirmDialog
            question={deleteQuestion}
            onAnswer={answerDelete}
          />
          <SaveDeletesDialog question={saveQuestion} onAnswer={answerSave} />
        </PageSaveContext.Provider>
      </PageSaveReloadingContext.Provider>
    </PageSaveInternalsContext.Provider>
  );
}
