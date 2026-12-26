import {
  Suspense,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChangeEvent, DragEvent, MouseEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BracketsCurlyIcon as BracketsCurly } from "@phosphor-icons/react/BracketsCurly";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";

import type {
  SettingsRecord,
  SettingsResponse,
  ThemeDocument,
} from "@veolms/contracts";
import { SETTINGS_DOCUMENT_MAX_BYTES } from "@veolms/contracts/settings";

import { Button } from "../components/Button";
import { getApiError } from "../lib/api-error";
import { askFirst } from "../shell/askFirst";
import {
  claimSettingsWriteIntent,
  settingsKeys,
  shouldPublishSettingsRecord,
  useCreateSettings,
  useSettings,
  useSettingsAccountId,
  useUpdateSettings,
} from "../services/settings";
import { themeRevealOriginFromClick } from "../shell/themeViewTransition";
import { authStore } from "../store/auth.store";
import { activateCustomTheme, claimThemeChoice } from "./customThemeRuntime";
import {
  getActiveCustomThemeSnapshot,
  useActiveCustomTheme,
} from "./customThemeStore";
import { markSettingsDocumentSaved } from "./customThemeStorage";
import { extractPaletteTokens } from "./paletteTokens";
import {
  parseSettingsDraft,
  serializeSettingsDraft,
  themeToDraft,
  type SettingsValidationIssue,
} from "./settingsDocument";
import {
  SettingsJsonCodeSkeleton,
  SettingsJsonEditorSkeleton,
} from "./SettingsJsonEditorSkeleton";
import { snapshotFromRecord } from "./settingsJsonRouting";
import { createThemeFromPalette, type ThemeMode } from "./themeKit";
import { UnsavedSettingsGuard } from "./UnsavedSettingsGuard";

const SettingsJsonMonacoEditor = lazy(
  () => import("./monaco/SettingsJsonMonacoEditor"),
);

const SETTINGS_THEME_NAME = "My theme";

const EXPORT_FAILED = "Could not export settings.json — ";
/** Stable identity keeps the editor's marker effect from running needlessly. */
const NO_ISSUES: readonly SettingsValidationIssue[] = [];

function activeAccountId(): string | null {
  return authStore.getState().user?.id ?? null;
}

function accountScope(accountId: string | null): string {
  return accountId ?? "anonymous";
}

function scopedLoadedKey(accountId: string | null, key: string): string {
  return `${accountScope(accountId)}:${key}`;
}

function loadedKeyBelongsTo(
  loadedKey: string | null,
  accountId: string | null,
): boolean {
  return (
    loadedKey !== null && loadedKey.startsWith(`${accountScope(accountId)}:`)
  );
}

export interface SettingsJsonEditorProps {
  /** The built-in palette currently chosen, used for the first document. */
  academyTheme: string;
  /** The light/dark mode currently on screen, so the editor matches it. */
  currentMode: ThemeMode;
}

/**
 * One settings.json per account. The `theme` method is the custom palette;
 * the envelope leaves room for other settings methods later. The database is
 * the sync point across sessions, while the shell can still restore the last
 * applied document locally before the API answers.
 */
export default function SettingsJsonEditor({
  academyTheme,
  currentMode,
}: SettingsJsonEditorProps) {
  const settingsQuery = useSettings();
  const accountId = useSettingsAccountId();
  const accountScopeToken = accountScope(accountId);
  const activeTheme = useActiveCustomTheme();
  const queryClient = useQueryClient();
  const record = settingsQuery.data?.settings ?? null;

  const createSettings = useCreateSettings();
  const updateSettings = useUpdateSettings();

  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [baseLoading, setBaseLoading] = useState(false);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [baseAttempt, setBaseAttempt] = useState(0);
  const [revealRequest, setRevealRequest] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [externalValueRevision, setExternalValueRevision] = useState(0);

  // Only a document replacement that is not the editor's own typing asks
  // Monaco to replace its model text. A delayed prop render from an older
  // edit must not overwrite text the learner has typed since.
  const replaceExternalText = useCallback((next: string) => {
    setExternalValueRevision((revision) => revision + 1);
    setText(next);
  }, []);

  // Parsing is deferred so a burst of typing stays responsive; the editor's
  // squiggles and the header status catch up in the next low-priority render.
  const deferredText = useDeferredValue(text);

  // Which account the current draft came from; mutated only together with
  // the draft/baseline so an in-flight response cannot leak into another
  // account's editor.
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const accountScopeRef = useRef(accountScopeToken);
  // Account scope whose saved record has already been loaded into this mount.
  const loadedOnceRef = useRef<string | null>(null);
  const baseRequestRef = useRef(0);
  const baseFailedForRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Bumped by every draft change (typing, import, load) so an async file read
  // that finishes later cannot replace a newer document.
  const draftGenerationRef = useRef(0);
  // The latest values, for async callbacks that must not compare against the
  // render that started them (a save can finish after more typing).
  const textRef = useRef(text);
  textRef.current = text;
  const savedTextRef = useRef(savedText);
  savedTextRef.current = savedText;
  const loadedKeyRef = useRef(loadedKey);
  loadedKeyRef.current = loadedKey;

  const isCurrentAccount = useCallback((forAccount: string | null) => {
    return (
      activeAccountId() === forAccount && accountIdRef.current === forAccount
    );
  }, []);

  const loadThemeDocument = useCallback(
    (document: ThemeDocument, key: string, revision: number | null) => {
      const next = serializeSettingsDraft(themeToDraft(document));
      const nextKey = scopedLoadedKey(accountIdRef.current, key);
      draftGenerationRef.current += 1;
      textRef.current = next;
      savedTextRef.current = next;
      loadedKeyRef.current = nextKey;
      replaceExternalText(next);
      setSavedText(next);
      setLoadedKey(nextKey);
      setBaseRevision(revision);
      setNotice(null);
      setActionError(null);
      setBaseError(null);
    },
    [replaceExternalText],
  );

  // A saved document can arrive after the learner has already typed a draft
  // (for example, the record from a create that just finished). Move the
  // saved baseline, but keep newer editor text when the two differ.
  const hydrateSavedDocument = useCallback(
    (document: ThemeDocument, revision: number) => {
      const next = serializeSettingsDraft(themeToDraft(document));
      const currentAccount = accountIdRef.current;
      const sameAccountLoaded = loadedKeyBelongsTo(
        loadedKeyRef.current,
        currentAccount,
      );
      const keepDraft =
        sameAccountLoaded && textRef.current !== savedTextRef.current;
      const nextKey = scopedLoadedKey(currentAccount, `settings:${revision}`);
      savedTextRef.current = next;
      loadedKeyRef.current = nextKey;
      setSavedText(next);
      setLoadedKey(nextKey);
      setBaseRevision(revision);
      setNotice(null);
      setActionError(null);
      setBaseError(null);
      if (!keepDraft) {
        draftGenerationRef.current += 1;
        textRef.current = next;
        replaceExternalText(next);
      }
    },
    [replaceExternalText],
  );

  // Reset the draft, loaded revision and pending work when the signed-in
  // account changes. A background refresh for the same account never enters
  // this branch and keeps a dirty draft.
  useLayoutEffect(() => {
    if (accountScopeRef.current === accountScopeToken) return;
    accountScopeRef.current = accountScopeToken;
    draftGenerationRef.current += 1;
    baseRequestRef.current += 1;
    loadedOnceRef.current = null;
    baseFailedForRef.current = null;
    textRef.current = "";
    savedTextRef.current = "";
    loadedKeyRef.current = null;
    replaceExternalText("");
    setSavedText("");
    setLoadedKey(null);
    setBaseRevision(null);
    setNotice(null);
    setActionError(null);
    setBaseLoading(false);
    setBaseError(null);
    setBaseAttempt(0);
    setRevealRequest(0);
    setDragActive(false);
    createSettings.reset();
    updateSettings.reset();
  }, [accountScopeToken, createSettings, replaceExternalText, updateSettings]);

  // A saved document arrives after the first read. Load it once per account;
  // a background revision change must not discard what is being typed.
  useEffect(() => {
    if (!record) return;
    if (loadedOnceRef.current === accountScopeToken) return;
    loadedOnceRef.current = accountScopeToken;
    hydrateSavedDocument(record.settings.methods.theme, record.revision);
  }, [accountScopeToken, hydrateSavedDocument, record]);

  // A saved record proves the file exists, even when this browser has never
  // opened it before (a different device, or cleared local storage).
  useEffect(() => {
    if (record) markSettingsDocumentSaved(accountId);
  }, [accountId, record]);

  // A manual palette choice updates the same file. When nothing is being
  // typed, follow the new revision; a dirty draft is kept and the save
  // guard reports the conflict instead of silently replacing it.
  useEffect(() => {
    if (!record || loadedOnceRef.current !== accountScopeToken) return;
    const key = scopedLoadedKey(accountId, `settings:${record.revision}`);
    if (loadedKeyRef.current === key) return;
    const sameAccountLoaded = loadedKeyBelongsTo(
      loadedKeyRef.current,
      accountId,
    );
    if (sameAccountLoaded && textRef.current !== savedTextRef.current) return;
    loadThemeDocument(
      record.settings.methods.theme,
      `settings:${record.revision}`,
      record.revision,
    );
  }, [
    accountId,
    accountScopeToken,
    loadThemeDocument,
    loadedKey,
    record,
    savedText,
    text,
  ]);

  // With no saved document, start from the last applied local copy when
  // there is one, otherwise copy the built-in palette that is on screen.
  useEffect(() => {
    if (!settingsQuery.isSuccess) return;
    if (record) return;
    if (loadedKeyBelongsTo(loadedKeyRef.current, accountId)) return;
    if (baseLoading) return;
    // A failed read stays failed until the learner retries or picks another
    // palette; toggling baseLoading must not trigger an endless retry loop.
    if (baseFailedForRef.current === academyTheme) return;

    const snapshot = getActiveCustomThemeSnapshot();
    if (snapshot) {
      loadThemeDocument(
        snapshot.document,
        `snapshot:${snapshot.revision}`,
        null,
      );
      return;
    }

    const requestAccount = accountIdRef.current;
    const requestId = ++baseRequestRef.current;
    // A saved document may arrive while extraction is pending. Loading it
    // bumps the draft generation; that must reject this older palette result
    // just like typing or importing does, or it would replace newer text.
    const requestGeneration = draftGenerationRef.current;
    setBaseLoading(true);
    setBaseError(null);
    void extractPaletteTokens(academyTheme)
      .then((tokens) => {
        if (baseRequestRef.current !== requestId) return;
        if (!isCurrentAccount(requestAccount)) return;
        if (draftGenerationRef.current !== requestGeneration) return;
        loadThemeDocument(
          createThemeFromPalette(SETTINGS_THEME_NAME, academyTheme, tokens),
          `built-in:${academyTheme}`,
          null,
        );
      })
      .catch((error: unknown) => {
        if (baseRequestRef.current !== requestId) return;
        if (!isCurrentAccount(requestAccount)) return;
        baseFailedForRef.current = academyTheme;
        setBaseError(getApiError(error).message);
      })
      .finally(() => {
        if (baseRequestRef.current !== requestId) return;
        if (!isCurrentAccount(requestAccount)) return;
        setBaseLoading(false);
      });
  }, [
    academyTheme,
    accountId,
    baseAttempt,
    baseLoading,
    isCurrentAccount,
    loadThemeDocument,
    record,
    settingsQuery.isSuccess,
  ]);

  const loadedForAccount = loadedKeyBelongsTo(loadedKey, accountId);
  const parse = useMemo(
    () => (loadedForAccount ? parseSettingsDraft(deferredText) : null),
    [deferredText, loadedForAccount],
  );
  const issues = parse?.status === "invalid" ? parse.issues : NO_ISSUES;

  const dirty = loadedForAccount && text !== savedText;
  const isValid = parse?.status === "valid";
  const isActive = Boolean(record && activeTheme);
  const isSaving = createSettings.isPending || updateSettings.isPending;
  const problemCount = parse?.status === "invalid" ? parse.issues.length : 0;

  const reloadLatest = async () => {
    const requestAccount = accountIdRef.current;
    const requestGeneration = draftGenerationRef.current;
    const shownError = actionError;
    const startedOn = loadedKeyRef.current;
    setActionError(null);
    setNotice(null);
    // Counts as loaded: otherwise the answer moves the saved baseline under a
    // draft that is kept, and the next save overwrites the newer version.
    loadedOnceRef.current = accountScope(requestAccount);
    const result = await settingsQuery.refetch();
    if (!isCurrentAccount(requestAccount)) return;
    // A failed read still carries the older data; it must not replace the draft.
    if (result.isError) {
      setActionError(result.error.message);
      return;
    }
    const saved = result.data?.settings;
    // Typing or importing while the reload was waiting makes this draft newer
    // than the server answer; keep it instead of replacing it.
    if (draftGenerationRef.current !== requestGeneration) return;
    const load = () => {
      if (!isCurrentAccount(requestAccount)) return;
      setActionError(null);
      if (saved) {
        loadThemeDocument(
          saved.settings.methods.theme,
          `settings:${saved.revision}`,
          saved.revision,
        );
        return;
      }
      draftGenerationRef.current += 1;
      loadedKeyRef.current = null;
      setLoadedKey(null);
      setBaseRevision(null);
      setBaseAttempt((attempt) => attempt + 1);
    };
    if (textRef.current === savedTextRef.current) {
      load();
      return;
    }
    // Cancel leaves the page as it was, message and button included, unless a
    // save answered meanwhile: its error is newer, its success ends the old one.
    if (loadedKeyRef.current === startedOn)
      setActionError((shown) => shown ?? shownError);
    askFirst(
      {
        title: "Load the latest version?",
        description:
          "What you typed here is not saved and will be replaced. Export it first to keep it.",
        confirmLabel: "Load latest",
      },
      load,
    );
  };

  const retryBaseDocument = () => {
    if (baseLoading) return;
    baseFailedForRef.current = null;
    setBaseError(null);
    setBaseAttempt((attempt) => attempt + 1);
  };

  const apply = (event: MouseEvent<HTMLButtonElement>) => {
    // Use the text that is on screen now, not the deferred parse, so a click
    // that lands in the same frame as the last keystroke cannot save an older
    // document.
    const latest = loadedForAccount ? parseSettingsDraft(text) : null;
    if (latest?.status !== "valid") return;
    const initiatingAccount = accountIdRef.current;
    if (!isCurrentAccount(initiatingAccount)) return;
    // Applying the saved custom document, or saving this one, is newer
    // settings intent than any palette sync still in flight, and it makes a
    // pending palette transition stale.
    claimSettingsWriteIntent();
    const applyThemeGeneration = claimThemeChoice();
    const origin = themeRevealOriginFromClick(event) ?? undefined;
    setActionError(null);
    setNotice(null);
    const document = latest.document;
    const theme = latest.theme;
    const submittedText = text;

    if (record && !dirty) {
      activateCustomTheme(snapshotFromRecord(record, theme), {
        animate: true,
        origin,
      });
      setNotice("Applied.");
      return;
    }

    const onSuccess = (saved: SettingsRecord) => {
      if (!isCurrentAccount(initiatingAccount)) return;
      const latestCached =
        queryClient.getQueryData<SettingsResponse>(
          settingsKeys.account(initiatingAccount),
        )?.settings ?? null;
      // A newer revision was published by another flow (for example a
      // palette sync) while this save was in flight. Do not replace it with
      // the stale response.
      if (!shouldPublishSettingsRecord(latestCached, saved)) return;
      loadedOnceRef.current = accountScope(initiatingAccount);
      const savedTheme = saved.settings.methods.theme;
      markSettingsDocumentSaved(initiatingAccount);
      const savedDraft = serializeSettingsDraft(themeToDraft(savedTheme));
      // The learner may have kept typing while the save was in flight. Keep
      // that newer text; only the saved baseline moves forward.
      const keepNewerText = textRef.current !== submittedText;
      savedTextRef.current = savedDraft;
      const nextLoadedKey = scopedLoadedKey(
        initiatingAccount,
        `settings:${saved.revision}`,
      );
      loadedKeyRef.current = nextLoadedKey;
      setSavedText(savedDraft);
      setLoadedKey(nextLoadedKey);
      setBaseRevision(saved.revision);
      setNotice(null);
      setActionError(null);
      setBaseError(null);
      if (!keepNewerText) {
        draftGenerationRef.current += 1;
        textRef.current = savedDraft;
        replaceExternalText(savedDraft);
      }
      const applied = activateCustomTheme(
        snapshotFromRecord(saved, savedTheme),
        {
          animate: true,
          origin,
          expectedGeneration: applyThemeGeneration,
        },
      );
      setNotice(applied ? "Saved and applied." : "Saved.");
    };
    const onError = (error: { message: string }) => {
      if (!isCurrentAccount(initiatingAccount)) return;
      setActionError(error.message);
    };

    // Awaited, not passed to `mutate`: its callbacks are dropped once the
    // editor unmounts, and a theme saved while leaving must still be applied.
    if (record) {
      void updateSettings
        .mutateAsync({
          accountId: initiatingAccount,
          // The revision the loaded draft was based on, not whatever a
          // background read has since brought in: a newer server revision
          // must answer 409 instead of being overwritten.
          revision: baseRevision ?? record.revision,
          settings: document,
        })
        .then(onSuccess, onError);
      return;
    }

    void createSettings
      .mutateAsync({ accountId: initiatingAccount, settings: document })
      .then(onSuccess, onError);
  };

  // The file stays plain JSON, so a learner can keep it in a repository or
  // open it on another machine. Import checks it with the same parser that
  // gates Apply before it replaces the document on screen; the server checks
  // it again when it is saved.
  const exportSettings = () => {
    const latest = loadedForAccount ? parseSettingsDraft(text) : null;
    if (latest?.status !== "valid") {
      const first = latest?.issues[0];
      setNotice(null);
      setActionError(
        first
          ? `${EXPORT_FAILED}${first.path}: ${first.message}`
          : `${EXPORT_FAILED}it is not a valid theme document.`,
      );
      return;
    }
    // Only its own message: a refused save keeps "Load latest" beside it.
    setActionError((shown) =>
      shown?.startsWith(EXPORT_FAILED) ? null : shown,
    );
    const url = URL.createObjectURL(
      new Blob([serializeSettingsDraft(latest.draft)], {
        type: "application/json",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "settings.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  // The Import button and a file dropped on the card take the same path:
  // read, check it with the parser that gates Apply, and load it without
  // saving. A valid file still needs Apply, as any other edit does.
  const loadSettingsFile = async (file: File) => {
    const requestAccount = accountIdRef.current;
    const generation = (draftGenerationRef.current += 1);
    const shownError = actionError;
    const startedOn = loadedKeyRef.current;
    setActionError(null);
    setNotice(null);
    if (file.size > SETTINGS_DOCUMENT_MAX_BYTES) {
      setActionError(
        `settings.json must be ${Math.round(
          SETTINGS_DOCUMENT_MAX_BYTES / 1024,
        )} KB or smaller.`,
      );
      return;
    }
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      if (
        draftGenerationRef.current !== generation ||
        !isCurrentAccount(requestAccount)
      ) {
        return;
      }
      setActionError("Could not read that file.");
      return;
    }
    // A newer edit, import or document load supersedes this file read.
    if (
      draftGenerationRef.current !== generation ||
      !isCurrentAccount(requestAccount)
    ) {
      return;
    }
    // Editors on Windows may write a byte-order mark; it is not JSON.
    raw = raw.replace(/^\uFEFF/u, "");
    const imported = parseSettingsDraft(raw);
    if (imported.status !== "valid") {
      const first = imported.issues[0];
      setActionError(
        first
          ? `Could not import settings.json — ${first.path}: ${first.message}`
          : "Could not import settings.json — it is not a valid theme document.",
      );
      return;
    }
    const next = serializeSettingsDraft(imported.draft);
    const load = () => {
      if (!isCurrentAccount(requestAccount)) return;
      setActionError(null);
      textRef.current = next;
      replaceExternalText(next);
      setNotice("Loaded settings.json. Apply to save it.");
    };
    const typed = textRef.current;
    if (typed === savedTextRef.current || typed === next) {
      load();
      return;
    }
    // Cancel leaves the page as it was, message and button included, unless a
    // save answered meanwhile: its error is newer, its success ends the old one.
    if (loadedKeyRef.current === startedOn)
      setActionError((shown) => shown ?? shownError);
    askFirst(
      {
        title: "Replace your unsaved changes?",
        description:
          "What you changed here is not saved. Loading this file replaces it, and it cannot be undone.",
        confirmLabel: "Replace",
      },
      load,
    );
  };

  const handleEditorChange = useCallback((next: string) => {
    draftGenerationRef.current += 1;
    textRef.current = next;
    setText(next);
  }, []);

  const importSettings = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (file) void loadSettingsFile(file);
  };

  const dragCarriesFile = (event: DragEvent<HTMLElement>) =>
    event.dataTransfer.types.includes("Files");

  const onDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!dragCarriesFile(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDragActive(true);
  };

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!dragCarriesFile(event)) return;
    // Without this the browser opens the file instead of dropping it.
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setDragActive(false);
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    if (!dragCarriesFile(event)) return;
    event.preventDefault();
    // The file becomes the document; Monaco must not also insert its path.
    event.stopPropagation();
    setDragActive(false);
    const [file] = Array.from(event.dataTransfer.files);
    if (file) void loadSettingsFile(file);
  };

  if (settingsQuery.isPending) {
    return <SettingsJsonEditorSkeleton status="Loading your settings…" />;
  }

  // A failed background refresh must not take away a file already open.
  if (settingsQuery.isError && !loadedForAccount) {
    return (
      <ErrorState
        title="Could not load your settings"
        message={settingsQuery.error.message}
        onRetry={() => void settingsQuery.refetch()}
      />
    );
  }

  if (!loadedForAccount && baseLoading) {
    return (
      <SettingsJsonEditorSkeleton status="Reading your current palette…" />
    );
  }

  if (!loadedForAccount && baseError) {
    return (
      <ErrorState
        title="Could not read your current palette"
        message={baseError}
        onRetry={retryBaseDocument}
      />
    );
  }

  if (!loadedForAccount) {
    return <SettingsJsonEditorSkeleton status="Loading your settings…" />;
  }

  return (
    <div className="settings-content flex min-h-0 flex-1 flex-col">
      <UnsavedSettingsGuard dirty={dirty} />
      <section
        aria-label="settings.json editor"
        className="flex min-h-96 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-(--border-strong) bg-(--card-surface) shadow-(--card-shadow)"
        onDragEnterCapture={onDragEnter}
        onDragOverCapture={onDragOver}
        onDragLeave={onDragLeave}
        onDropCapture={onDrop}
      >
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-(--border) bg-(--surface-strong) px-3 py-2.5 sm:px-4">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 flex items-center gap-2 text-[0.95rem] font-bold tracking-[-0.01em] text-(--text)">
              <span
                className="grid size-6 shrink-0 place-items-center rounded-md bg-(--accent-soft) text-(--accent-ink)"
                aria-hidden="true"
              >
                <BracketsCurly size={14} weight="bold" />
              </span>
              <span className="truncate">settings.json</span>
            </h2>
            <p className="m-0 mt-1 flex flex-wrap items-center gap-2 text-[0.7rem] text-(--muted)">
              <span>
                {dirty
                  ? "Unsaved changes"
                  : record
                    ? `Synced · revision ${record.revision}`
                    : "Not saved yet"}
              </span>
              {parse ? (
                problemCount > 0 ? (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] px-2 py-0.5 text-[0.62rem] font-bold text-(--danger) transition-colors hover:bg-[color-mix(in_srgb,var(--danger)_20%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--danger)"
                    title="Go to the first problem"
                    onClick={() => setRevealRequest((request) => request + 1)}
                  >
                    <WarningCircle size={10} weight="fill" />
                    {problemCount} {problemCount === 1 ? "problem" : "problems"}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[0.62rem] font-bold text-(--accent-ink,var(--accent))">
                    <Check size={9} weight="bold" />
                    Valid
                  </span>
                )
              ) : null}
              {isActive ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-(--accent-soft) px-2 py-0.5 text-[0.62rem] font-bold text-(--accent-ink)">
                  <Check size={9} weight="bold" />
                  Applied
                </span>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={importSettings}
            />
            <Button
              variant="quiet"
              className="h-8! gap-1.5! px-2.5! text-[0.7rem]!"
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadSimple size={13} weight="bold" aria-hidden="true" />
              Import
            </Button>
            <Button
              variant="quiet"
              className="h-8! gap-1.5! px-2.5! text-[0.7rem]!"
              onClick={exportSettings}
            >
              <DownloadSimple size={13} weight="bold" aria-hidden="true" />
              Export
            </Button>
            <Button
              variant="primary"
              className="h-8! px-3! text-[0.72rem]!"
              disabled={!isValid || isSaving}
              onClick={apply}
            >
              {isSaving ? "Applying…" : "Apply"}
            </Button>
          </div>
        </header>

        {actionError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 border-b border-(--danger) bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] px-3 py-2 text-[0.74rem] font-semibold text-(--danger) sm:px-4"
          >
            <WarningCircle size={15} weight="fill" className="shrink-0" />
            <span className="min-w-0 flex-1">{actionError}</span>
            <Button
              variant="quiet"
              className="h-7! px-2! text-[0.66rem]!"
              onClick={() => void reloadLatest()}
            >
              Load latest
            </Button>
          </div>
        ) : null}

        {notice ? (
          <p
            role="status"
            className="m-0 flex items-center gap-1.5 border-b border-(--accent-border) bg-(--accent-soft) px-3 py-2 text-[0.74rem] font-semibold text-(--accent-ink) sm:px-4"
          >
            <Check size={13} weight="bold" />
            {notice}
          </p>
        ) : null}

        {/* The problems live inside the editor as squiggles, gutter markers and
            hovers, so this host always gets every pixel below the header. The
            card takes the rest of the page's height: a problem cannot make the
            editor shrink or push the page taller. */}
        <div className="relative flex min-h-72 min-w-0 flex-1 flex-col bg-(--surface)">
          <Suspense fallback={<SettingsJsonCodeSkeleton />}>
            <SettingsJsonMonacoEditor
              value={text}
              valueRevision={externalValueRevision}
              mode={currentMode}
              onChange={handleEditorChange}
              issues={issues}
              revealRequest={revealRequest}
            />
          </Suspense>
          {dragActive ? (
            <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[color-mix(in_srgb,var(--surface)_78%,transparent)] p-6">
              <div className="flex max-w-sm flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-(--accent) bg-(--surface-strong) px-8 py-6 text-center shadow-(--card-shadow)">
                <UploadSimple
                  size={24}
                  weight="bold"
                  className="text-(--accent-ink,var(--accent))"
                  aria-hidden="true"
                />
                <p className="m-0 text-[0.9rem] font-bold text-(--text)">
                  Drop settings.json here
                </p>
                <p className="m-0 text-[0.74rem] text-(--muted)">
                  A valid file replaces the document on screen. Apply saves it.
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function ErrorState({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>{title}</h2>
          <p>{message}</p>
        </div>
      </header>
      <Button variant="helper" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
