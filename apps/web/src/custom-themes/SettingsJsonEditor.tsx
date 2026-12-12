import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MouseEvent } from "react";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XIcon as X } from "@phosphor-icons/react/X";

import type { SettingsRecord, ThemeDocument } from "@veolms/contracts";

import { Button } from "../components/Button";
import { getApiError } from "../lib/api-error";
import type { NavigateTo } from "../routing/navigation";
import {
  useCreateSettings,
  useSettings,
  useUpdateSettings,
} from "../services/settings";
import { themeRevealOriginFromClick } from "../shell/themeViewTransition";
import { activateCustomTheme } from "./customThemeRuntime";
import {
  getActiveCustomThemeSnapshot,
  useActiveCustomTheme,
} from "./customThemeStore";
import { extractPaletteTokens } from "./paletteTokens";
import {
  createSettingsDocument,
  parseSettingsDraft,
  serializeSettingsDocument,
  type SettingsDocument,
} from "./settingsDocument";
import { snapshotFromRecord } from "./settingsJsonRouting";
import {
  createThemeFromPalette,
  removeThemeMode,
  themeModes,
  tokensForMode,
  type ThemeMode,
} from "./themeKit";

const SettingsJsonMonacoEditor = lazy(
  () => import("./monaco/SettingsJsonMonacoEditor"),
);

const SETTINGS_THEME_NAME = "My theme";
const APPEARANCE_PATH = "/settings/appearance";

export interface SettingsJsonEditorProps {
  /** The built-in palette currently chosen, used for the first document. */
  academyTheme: string;
  /** The light/dark mode currently on screen, so the editor matches it. */
  currentMode: ThemeMode;
  onNavigatePage: NavigateTo;
}

function ModeChip({
  mode,
  onRemove,
}: {
  mode: ThemeMode;
  onRemove?: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-(--border) bg-(--surface-strong) py-0.5 pl-2.5 pr-1 text-[0.68rem] font-semibold text-(--text-secondary)">
      {mode === "light" ? "Light" : "Dark"}
      {onRemove ? (
        <button
          type="button"
          className="grid h-5 w-5 place-items-center rounded-full border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text)"
          aria-label={`Remove the ${mode} variant`}
          title={`Remove the ${mode} variant`}
          onClick={onRemove}
        >
          <X size={10} weight="bold" />
        </button>
      ) : null}
    </span>
  );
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
  onNavigatePage,
}: SettingsJsonEditorProps) {
  const settingsQuery = useSettings();
  const activeTheme = useActiveCustomTheme();
  const record = settingsQuery.data?.settings ?? null;

  const createSettings = useCreateSettings();
  const updateSettings = useUpdateSettings();

  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [lastValid, setLastValid] = useState<ThemeDocument | null>(null);
  const [modeNotice, setModeNotice] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [baseLoading, setBaseLoading] = useState(false);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [baseAttempt, setBaseAttempt] = useState(0);

  const loadedOnceRef = useRef(false);
  const baseRequestRef = useRef(0);

  const loadThemeDocument = useCallback(
    (document: ThemeDocument, key: string) => {
      const next = serializeSettingsDocument(createSettingsDocument(document));
      setText(next);
      setSavedText(next);
      setLastValid(document);
      setLoadedKey(key);
      setModeNotice(null);
      setNotice(null);
      setActionError(null);
      setBaseError(null);
    },
    [],
  );

  // A saved document arrives after the first read. Load it once; a background
  // revision change must not discard what is being typed.
  useEffect(() => {
    if (!record) return;
    if (loadedOnceRef.current) return;
    loadedOnceRef.current = true;
    loadThemeDocument(
      record.settings.methods.theme,
      `settings:${record.revision}`,
    );
  }, [loadThemeDocument, record]);

  // With no saved document, start from the last applied local copy when
  // there is one, otherwise copy the built-in palette that is on screen.
  useEffect(() => {
    if (!settingsQuery.isSuccess) return;
    if (record) return;
    if (loadedKey !== null) return;
    if (baseLoading) return;

    const snapshot = getActiveCustomThemeSnapshot();
    if (snapshot) {
      loadThemeDocument(snapshot.document, `snapshot:${snapshot.revision}`);
      return;
    }

    const requestId = ++baseRequestRef.current;
    setBaseLoading(true);
    setBaseError(null);
    void extractPaletteTokens(academyTheme)
      .then((tokens) => {
        if (baseRequestRef.current !== requestId) return;
        loadThemeDocument(
          createThemeFromPalette(SETTINGS_THEME_NAME, academyTheme, tokens),
          `built-in:${academyTheme}`,
        );
      })
      .catch((error: unknown) => {
        if (baseRequestRef.current !== requestId) return;
        setBaseError(getApiError(error).message);
      })
      .finally(() => {
        if (baseRequestRef.current !== requestId) return;
        setBaseLoading(false);
      });
  }, [
    academyTheme,
    baseAttempt,
    baseLoading,
    loadThemeDocument,
    loadedKey,
    record,
    settingsQuery.isSuccess,
  ]);

  const parse = useMemo(
    () => (loadedKey !== null ? parseSettingsDraft(text) : null),
    [loadedKey, text],
  );

  useEffect(() => {
    if (parse?.status === "valid") {
      setLastValid(parse.document.methods.theme);
    }
  }, [parse]);

  const draftTheme =
    parse?.status === "valid" ? parse.document.methods.theme : lastValid;
  const draftModes = draftTheme ? themeModes(draftTheme) : [];
  const editorMode = draftModes.includes(currentMode)
    ? currentMode
    : (draftModes[0] ?? "dark");
  const editorTokens =
    draftTheme !== null ? tokensForMode(draftTheme, editorMode) : null;

  const dirty = loadedKey !== null && text !== savedText;
  const isValid = parse?.status === "valid";
  const isActive = Boolean(record && activeTheme);
  const themeName =
    (parse?.status === "valid"
      ? parse.document.methods.theme.name
      : undefined) ??
    record?.settings.methods.theme.name ??
    draftTheme?.name ??
    "Theme";
  const isSaving = createSettings.isPending || updateSettings.isPending;

  const removeVariant = (mode: ThemeMode) => {
    if (parse?.status !== "valid") {
      setActionError("Fix the JSON before removing a variant.");
      return;
    }
    const theme = parse.document.methods.theme;
    if (themeModes(theme).length <= 1) return;
    const nextTheme = removeThemeMode(theme, mode);
    const nextDocument: SettingsDocument = {
      ...parse.document,
      methods: { ...parse.document.methods, theme: nextTheme },
    };
    setText(serializeSettingsDocument(nextDocument));
    setLastValid(nextTheme);
    setModeNotice(
      `Removed the ${mode} variant. The other variant is unchanged; nothing was generated.`,
    );
    setNotice(null);
    setActionError(null);
  };

  const reloadLatest = async () => {
    setActionError(null);
    setNotice(null);
    loadedOnceRef.current = false;
    const result = await settingsQuery.refetch();
    const saved = result.data?.settings;
    if (saved) {
      loadedOnceRef.current = true;
      loadThemeDocument(
        saved.settings.methods.theme,
        `settings:${saved.revision}`,
      );
      return;
    }
    loadedOnceRef.current = true;
    setLoadedKey(null);
    setBaseAttempt((attempt) => attempt + 1);
  };

  const retryBaseDocument = () => {
    if (baseLoading) return;
    setBaseError(null);
    setBaseAttempt((attempt) => attempt + 1);
  };

  const apply = (event: MouseEvent<HTMLButtonElement>) => {
    if (parse?.status !== "valid") return;
    const origin = themeRevealOriginFromClick(event) ?? undefined;
    setActionError(null);
    setNotice(null);
    const document = parse.document;
    const theme = document.methods.theme;

    if (record && !dirty) {
      activateCustomTheme(snapshotFromRecord(record, theme), {
        animate: true,
        origin,
      });
      setNotice("Applied.");
      return;
    }

    const onSuccess = (saved: SettingsRecord) => {
      loadedOnceRef.current = true;
      const savedTheme = saved.settings.methods.theme;
      loadThemeDocument(savedTheme, `settings:${saved.revision}`);
      activateCustomTheme(snapshotFromRecord(saved, savedTheme), {
        animate: true,
        origin,
      });
      setNotice("Saved and applied.");
    };
    const onError = (error: { message: string }) => {
      setActionError(error.message);
    };

    if (record) {
      updateSettings.mutate(
        {
          revision: record.revision,
          settings: document,
        },
        { onSuccess, onError },
      );
      return;
    }

    createSettings.mutate(document, { onSuccess, onError });
  };

  if (settingsQuery.isPending) {
    return <LoadingState label="Loading your settings…" />;
  }

  if (settingsQuery.isError) {
    return (
      <ErrorState
        title="Could not load your settings"
        message={settingsQuery.error.message}
        onRetry={() => void settingsQuery.refetch()}
      />
    );
  }

  if (loadedKey === null && baseLoading) {
    return <LoadingState label="Reading your current palette…" />;
  }

  if (loadedKey === null && baseError) {
    return (
      <ErrorState
        title="Could not read your current palette"
        message={baseError}
        onRetry={retryBaseDocument}
      />
    );
  }

  if (loadedKey === null) {
    return <LoadingState label="Loading your settings…" />;
  }

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div className="min-w-0">
          <button
            type="button"
            className="mb-2 inline-flex items-center gap-1.5 border-0 bg-transparent p-0 text-[0.72rem] font-semibold text-(--muted) hover:text-(--text)"
            onClick={() => onNavigatePage(APPEARANCE_PATH)}
          >
            <ArrowLeft size={13} weight="bold" />
            Appearance
          </button>
          <h2 className="truncate">settings.json</h2>
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-(--text-secondary)">
              {themeName}
            </span>
            {isActive ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-(--accent-soft) px-2 py-0.5 text-[0.64rem] font-bold text-(--accent-ink)">
                <Check size={10} weight="bold" />
                Applied
              </span>
            ) : null}
            <span>
              {dirty
                ? "Unsaved changes"
                : record
                  ? `Synced · revision ${record.revision}`
                  : "Not saved yet"}
            </span>
          </p>
        </div>
      </header>

      {actionError ? (
        <div
          role="alert"
          className="mb-3 flex items-start gap-2 rounded-lg border border-(--danger) bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] px-3 py-2 text-[0.8rem] font-semibold text-(--danger)"
        >
          <WarningCircle size={16} weight="fill" className="mt-0.5 shrink-0" />
          <span className="flex-1">{actionError}</span>
          <Button
            variant="quiet"
            className="h-7! px-2! text-[0.68rem]!"
            onClick={() => void reloadLatest()}
          >
            Load latest
          </Button>
        </div>
      ) : null}

      {notice ? (
        <p
          role="status"
          className="mb-3 flex items-center gap-1.5 rounded-lg border border-(--accent-border) bg-(--accent-soft) px-3 py-2 text-[0.78rem] font-semibold text-(--accent-ink)"
        >
          <Check size={14} weight="bold" />
          {notice}
        </p>
      ) : null}

      {modeNotice ? (
        <p
          role="status"
          className="mb-3 flex items-start gap-1.5 rounded-lg border border-(--border-strong) bg-(--surface-strong) px-3 py-2 text-[0.78rem] font-semibold text-(--text-secondary)"
        >
          <WarningCircle size={14} weight="fill" className="mt-0.5 shrink-0" />
          {modeNotice}
        </p>
      ) : null}

      <section className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="m-0 text-[0.88rem] font-bold text-(--text)">
              settings.json
            </h3>
            <p className="m-0 mt-0.5 text-[0.7rem] text-(--muted)">
              The theme method is applied now; future methods can join it here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {draftModes.map((mode) => (
              <ModeChip
                key={mode}
                mode={mode}
                onRemove={
                  draftModes.length > 1 ? () => removeVariant(mode) : undefined
                }
              />
            ))}
            {draftModes.length === 1 ? (
              <span className="text-[0.68rem] text-(--muted)">
                One variant; the editor uses its {draftModes[0]} colours.
              </span>
            ) : null}
          </div>
        </div>

        <Suspense
          fallback={
            <div className="grid h-[min(60vh,34rem)] min-h-72 place-items-center rounded-lg border border-(--border-strong) bg-(--surface)">
              <span className="text-[0.78rem] text-(--muted)">
                Loading editor…
              </span>
            </div>
          }
        >
          <SettingsJsonMonacoEditor
            value={text}
            mode={editorMode}
            tokens={editorTokens}
            onChange={setText}
          />
        </Suspense>

        {parse?.status === "invalid" ? (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-(--danger) bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2"
          >
            <p className="m-0 text-[0.76rem] font-bold text-(--danger)">
              The document is not valid yet. The editor keeps the last valid
              colours until it is.
            </p>
            <ul className="m-0 mt-1.5 max-h-40 list-none space-y-1 overflow-auto p-0">
              {parse.issues.slice(0, 8).map((issue, index) => (
                <li
                  key={`${issue.path}-${index}`}
                  className="text-[0.72rem] leading-snug text-(--text-secondary)"
                >
                  <code className="rounded bg-(--surface-strong) px-1 py-0.5 text-[0.68rem] text-(--danger)">
                    {issue.path}
                  </code>{" "}
                  {issue.message}
                </li>
              ))}
            </ul>
            {parse.issues.length > 8 ? (
              <p className="m-0 mt-1 text-[0.68rem] text-(--muted)">
                And {parse.issues.length - 8} more.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={!isValid || isSaving}
            onClick={apply}
          >
            {isSaving ? "Applying…" : "Apply"}
          </Button>
          <span className="text-[0.7rem] text-(--muted)">
            Applying saves this file, then reveals the theme like the colour
            theme section does.
          </span>
        </div>
      </section>
    </div>
  );
}

function LoadingState({ label }: { label: string }) {
  return (
    <div className="settings-content">
      <p className="text-(--muted) text-[0.84rem]">{label}</p>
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
