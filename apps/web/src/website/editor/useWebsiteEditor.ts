import { sitePageDraftSchema, type SitePageResponse } from "@veolms/contracts";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";
import { getApiError } from "../../lib/api-error";
import { useAutosync, type AutosyncStatus } from "../../lib/autosync";
import {
  usePublishWebsitePage,
  useSaveWebsiteDraft,
  websiteService,
} from "../../services/website";
import {
  historyReducer,
  publishProblems,
  type EditablePage,
  type PageEdit,
} from "./pageDocument";

/** How long leaving the editor waits for the last save. */
const LEAVE_WAIT_MS = 3_000;

export type SaveState =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "offline" }
  | { kind: "error"; message: string }
  | { kind: "conflict" };

export function saveStateLabel(state: SaveState): string {
  switch (state.kind) {
    case "saved":
      return "All changes saved";
    case "saving":
      return "Saving…";
    case "offline":
      return "Offline: kept on this device";
    case "error":
      return "Not saved yet";
    case "conflict":
      return "Changed elsewhere";
  }
}

function toSaveState(
  status: AutosyncStatus,
  error: string,
  conflict: boolean,
): SaveState {
  if (conflict) return { kind: "conflict" };
  switch (status) {
    case "pending":
    case "syncing":
      return { kind: "saving" };
    case "offline":
      return { kind: "offline" };
    case "error":
    case "blocked":
    case "conflict":
      return {
        kind: "error",
        message: error || "This change isn't saved yet.",
      };
    default:
      return { kind: "saved" };
  }
}

/** Two tabs of one browser on the same page tell each other. */
function useOtherTabNotice(pageId: string): boolean {
  const [otherTab, setOtherTab] = useState(false);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return undefined;
    const channel = new BroadcastChannel(`veolms-site-page:${pageId}`);
    channel.onmessage = (event: MessageEvent<{ kind?: string }>) => {
      if (event.data?.kind === "open") {
        setOtherTab(true);
        channel.postMessage({ kind: "here" });
      } else if (event.data?.kind === "here") {
        setOtherTab(true);
      } else if (event.data?.kind === "closed") {
        setOtherTab(false);
      }
    };
    channel.postMessage({ kind: "open" });
    return () => {
      channel.postMessage({ kind: "closed" });
      channel.close();
    };
  }, [pageId]);
  return otherTab;
}

/**
 * The page being edited: its document with undo and redo, autosaved as a
 * draft through the shared autosave (`useAutosync`): a moment after each
 * change, at least every few seconds while typing, one request at a time,
 * retried, and kept in this browser until the server has it. A save from
 * another tab or person is never overwritten: the editor asks which
 * version to keep.
 */
export function useWebsiteEditor(loaded: SitePageResponse) {
  // The page as first opened. Later copies in the cache are this editor's
  // own saves, never a reason to start over.
  const [initial] = useState(loaded);
  const pageId = initial.page.id;
  const saveDraft = useSaveWebsiteDraft();
  const publishMutation = usePublishWebsitePage();
  const saveDraftRef = useRef(saveDraft.mutateAsync);
  saveDraftRef.current = saveDraft.mutateAsync;

  const [history, dispatch] = useReducer(historyReducer, {
    past: [],
    present: initial.document,
    future: [],
    coalesce: null,
  });
  const [current, setCurrent] = useState<SitePageResponse>(initial);
  const [conflict, setConflict] = useState<SitePageResponse | null>(null);
  const [restoredCopy, setRestoredCopy] = useState(false);
  const revision = useRef(initial.draftRevision);
  /** The document the server last confirmed. */
  const lastSaved = useRef<EditablePage>(initial.document);

  const autosync = useAutosync<EditablePage, SitePageResponse>({
    key: { entity: "site-page", entityId: pageId, scope: "draft" },
    initialValue: initial.document,
    debounceMs: 1_000,
    maxWaitMs: 5_000,
    validate: (document) => {
      const checked = sitePageDraftSchema.safeParse(document);
      return checked.success
        ? true
        : {
            valid: false,
            message: "Some words are longer than a page can hold.",
          };
    },
    sync: async (document) => {
      try {
        return await saveDraftRef.current({
          id: pageId,
          body: { document, baseRevision: revision.current },
        });
      } catch (failure) {
        if (getApiError(failure).status === 409) {
          setConflict(await websiteService.page(pageId));
        }
        throw failure;
      }
    },
    onSynced: (saved, submitted) => {
      revision.current = saved.draftRevision;
      lastSaved.current = submitted;
      setCurrent(saved);
      return undefined;
    },
  });
  const { update: syncUpdate, replaceFromServer } = autosync;
  // Autosave's flush changes on every render; this one never does.
  const flushRef = useRef(autosync.flush);
  flushRef.current = autosync.flush;
  const flush = useCallback(() => flushRef.current(), []);

  // The document last handed to autosave, to tell our own changes from a
  // copy autosave restored from this browser.
  const fed = useRef<EditablePage>(initial.document);

  // Every change (an edit, an undo, a redo) goes to autosave.
  useEffect(() => {
    if (history.present === fed.current) return;
    fed.current = history.present;
    syncUpdate(() => history.present);
  }, [history.present, syncUpdate]);

  // Unsaved changes kept in this browser (a closed tab, a lost connection)
  // come back when the page is opened again.
  useEffect(() => {
    if (autosync.isRestoring) return;
    if (autosync.value === fed.current) return;
    fed.current = autosync.value;
    dispatch({
      type: "edit",
      edit: { type: "replace", document: autosync.value },
      at: Date.now(),
    });
    setRestoredCopy(true);
    // Save it now (autosave also plans to; in development React runs the
    // effects twice, which can drop that plan).
    void flush().catch(() => {});
  }, [autosync.isRestoring, autosync.value, flush]);

  // Leaving the tab for another one is a good moment to save.
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") void flush().catch(() => {});
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => document.removeEventListener("visibilitychange", onHidden);
  }, [flush]);

  const unsaved = autosync.isDirty || conflict !== null;
  useBeforeUnloadWarning(unsaved);

  const edit = useCallback(
    (change: PageEdit) =>
      dispatch({ type: "edit", edit: change, at: Date.now() }),
    [],
  );
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);

  /** Keep what is on this screen; the other version stays in undo. */
  const keepMine = useCallback(() => {
    if (!conflict) return;
    revision.current = conflict.draftRevision;
    setConflict(null);
    void flush().catch(() => {});
  }, [conflict, flush]);

  /** Take the other version; what was on this screen stays in undo. */
  const takeTheirs = useCallback(() => {
    if (!conflict) return;
    revision.current = conflict.draftRevision;
    fed.current = conflict.document;
    lastSaved.current = conflict.document;
    replaceFromServer(conflict.document);
    dispatch({
      type: "edit",
      edit: { type: "replace", document: conflict.document },
      at: Date.now(),
    });
    setCurrent(conflict);
    setConflict(null);
  }, [conflict, replaceFromServer]);

  /** Waits (a little) for the last change to be saved, before leaving. */
  const settle = useCallback(async () => {
    await Promise.race([
      flush().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS)),
    ]);
  }, [flush]);

  const problems = useMemo(
    () => publishProblems(history.present),
    [history.present],
  );

  /** Publishes what is on screen. Returns what went wrong, or null. */
  const publish = useCallback(async (): Promise<string[] | null> => {
    if (problems.problems.length > 0) return problems.problems;
    await flush().catch(() => undefined);
    if (fed.current !== lastSaved.current) {
      return ["Your last changes aren't saved yet. Try again in a moment."];
    }
    try {
      const published = await publishMutation.mutateAsync({
        id: pageId,
        baseRevision: revision.current,
      });
      setCurrent(published);
      revision.current = published.draftRevision;
      return null;
    } catch (failure) {
      const error = getApiError(failure);
      return [error.message];
    }
  }, [flush, pageId, problems, publishMutation]);

  const otherTab = useOtherTabNotice(pageId);

  return {
    page: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    edit,
    undo,
    redo,
    current,
    setCurrent,
    saveState: toSaveState(autosync.status, autosync.error, conflict !== null),
    unsaved,
    retrySave: () => void flush().catch(() => {}),
    conflict,
    keepMine,
    takeTheirs,
    restoredCopy,
    dismissRestored: () => setRestoredCopy(false),
    otherTab,
    problems,
    settle,
    publish,
    publishing: publishMutation.isPending,
  };
}
