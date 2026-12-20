import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor/editor/editor.api";
// Only the editor features this file uses. monaco-editor's editor.api is the
// standalone core; the contributions below register the commands, menu,
// clipboard, suggestions, formatting, find and folding that a settings file
// needs. Importing the JSON language helper (`languages/features/json`) adds
// the language service and suggestions, and its worker helper is aliased to
// monacoWorkerFactory.ts so it does not pull in every other feature.
import "monaco-editor/editor/browser/coreCommands";
import "monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching";
import "monaco-editor/editor/contrib/clipboard/browser/clipboard";
import "monaco-editor/editor/contrib/colorPicker/browser/colorPickerContribution";
import "monaco-editor/editor/contrib/contextmenu/browser/contextmenu";
import "monaco-editor/editor/contrib/find/browser/findController";
import "monaco-editor/editor/contrib/folding/browser/folding";
import "monaco-editor/editor/contrib/format/browser/formatActions";
import "monaco-editor/editor/contrib/hover/browser/hoverContribution";
import "monaco-editor/editor/contrib/indentation/browser/indentation";
import "monaco-editor/editor/contrib/linesOperations/browser/linesOperations";
import "monaco-editor/editor/contrib/longLinesHelper/browser/longLinesHelper";
import "monaco-editor/editor/contrib/suggest/browser/suggestController";
import "monaco-editor/editor/contrib/wordOperations/browser/wordOperations";
import { jsonDefaults } from "monaco-editor/languages/features/json/register";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";

import type { ThemeTokenSet } from "@veolms/contracts/theme";

import "./settingsJsonMonacoEditor.css";

import { warmEditorAssetCache } from "../../services/serviceWorker";
import { readRootThemeTokens } from "../paletteTokens";
import {
  getSettingsEditorJsonSchema,
  type SettingsValidationIssue,
} from "../settingsDocument";
import { parseThemeColor } from "../themeColors";
import type { ThemeMode } from "../themeKit";
import { markersForIssues, SETTINGS_MARKER_OWNER } from "./settingsDiagnostics";
import {
  provideSettingsColorPresentations,
  provideSettingsDocumentColors,
} from "./settingsJsonColors";

interface MonacoEnvironmentLike {
  getWorker: (moduleId: string, label: string) => Worker;
}

(
  globalThis as unknown as { MonacoEnvironment: MonacoEnvironmentLike }
).MonacoEnvironment = {
  getWorker(_moduleId, label) {
    return label === "json" ? new JsonWorker() : new EditorWorker();
  },
};

const settingsSchema = getSettingsEditorJsonSchema();

jsonDefaults.setDiagnosticsOptions({
  validate: true,
  allowComments: false,
  // Syntax errors stay with the JSON worker, which knows the exact character.
  // Semantic checks come from the same Zod parse the Apply button uses, so
  // they are reported once and cannot disagree with it.
  schemaValidation: "ignore",
  schemas: [
    {
      uri: "inmemory://veolms/settings-editor.schema.json",
      fileMatch: ["*"],
      schema: settingsSchema,
    },
  ],
});

// The settings file is small and only needs these language services. Hover,
// symbols, colors and selection ranges would register providers that never
// run here. JSON folding stays available because indentation-based folding
// cannot fold a multiline object that arrives without indentation.
jsonDefaults.setModeConfiguration({
  documentFormattingEdits: true,
  documentRangeFormattingEdits: true,
  completionItems: true,
  hovers: false,
  documentSymbols: false,
  tokens: true,
  colors: false,
  foldingRanges: true,
  diagnostics: true,
  selectionRanges: false,
});

const DRAFT_THEME = "veolms-theme-draft";

/** One warm-up per page, however many times the editor remounts. */
let editorCacheWarmed = false;

/**
 * Monaco only understands hex colors in a theme, so every token is written in
 * that form. An unreadable (or missing) token keeps a mode-appropriate fallback
 * rather than leaving the editor with no color at all.
 */
function monacoHex(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const color = parseThemeColor(value);
  if (!color) return fallback;
  const channel = (part: number) =>
    Math.round(Math.min(255, Math.max(0, part)))
      .toString(16)
      .padStart(2, "0");
  const base = `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
  return color.a >= 1 ? base : `${base}${channel(color.a * 255)}`;
}

const SYNTAX_COLOR_TOKENS = [
  "--text",
  "--surface",
  "--text-secondary",
  "--muted",
  "--accent",
  "--accent-hover",
  "--accent-ink",
  "--accent-border",
  "--accent-soft",
  "--selected",
  "--hover",
  "--surface-strong",
  "--border",
  "--border-strong",
] as const;

/** The editor's own chrome and JSON syntax colors, taken from the draft. */
function buildDraftTheme(
  tokens: ThemeTokenSet,
  mode: ThemeMode,
): monaco.editor.IStandaloneThemeData {
  const dark = mode === "dark";
  const fallback = dark
    ? {
        background: "#1e1e1e",
        text: "#d4d4d4",
        secondary: "#ce9178",
        muted: "#858585",
        accent: "#569cd6",
        accentHover: "#c586c0",
        key: "#9cdcfe",
        border: "#3c3c3c",
        strong: "#5a5a5a",
      }
    : {
        background: "#ffffff",
        text: "#000000",
        secondary: "#0451a5",
        muted: "#6f6f6f",
        accent: "#0000ff",
        accentHover: "#af00db",
        key: "#a31515",
        border: "#e5e5e5",
        strong: "#c8c8c8",
      };
  const color = (
    key: (typeof SYNTAX_COLOR_TOKENS)[number],
    fallbackHex: string,
  ) => monacoHex(tokens[key], fallbackHex);
  const segment = (
    key: (typeof SYNTAX_COLOR_TOKENS)[number],
    fallbackHex: string,
  ) => {
    const resolved = color(key, fallbackHex);
    return resolved.startsWith("#") ? resolved.slice(1) : resolved;
  };

  const background = color("--surface", fallback.background);
  const text = color("--text", fallback.text);
  // Diagnostics are not part of a palette: a custom surface must not be able
  // to hide a red squiggle or make the gutter unreadable.
  const alert = dark
    ? { error: "#ff7a70", warning: "#e2c08d", info: "#75beff" }
    : { error: "#d13438", warning: "#bf8803", info: "#1a85ff" };

  return {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [
      { token: "", foreground: text.slice(1), background: background.slice(1) },
      {
        token: "string.key.json",
        foreground: segment("--accent-ink", fallback.key),
      },
      {
        token: "string.value.json",
        foreground: segment("--text-secondary", fallback.secondary),
      },
      {
        token: "number.json",
        foreground: segment("--accent", fallback.accent),
      },
      {
        token: "keyword.json",
        foreground: segment("--accent-hover", fallback.accentHover),
      },
      {
        token: "delimiter",
        foreground: segment("--muted", fallback.muted),
      },
      {
        token: "delimiter.bracket.json",
        foreground: segment("--muted", fallback.muted),
      },
      {
        token: "delimiter.array.json",
        foreground: segment("--muted", fallback.muted),
      },
      {
        token: "delimiter.colon.json",
        foreground: segment("--muted", fallback.muted),
      },
      {
        token: "delimiter.comma.json",
        foreground: segment("--muted", fallback.muted),
      },
      { token: "invalid", foreground: segment("--accent-hover", "f44747") },
    ],
    colors: {
      "editor.background": background,
      "editor.foreground": text,
      "editor.lineHighlightBackground": color("--hover", background),
      "editor.lineHighlightBorder": "#00000000",
      "editorLineNumber.foreground": color("--muted", fallback.muted),
      "editorLineNumber.activeForeground": color(
        "--text-secondary",
        fallback.secondary,
      ),
      "editorCursor.foreground": color("--accent", fallback.accent),
      "editor.selectionBackground": color("--accent-soft", "#264f78"),
      "editor.inactiveSelectionBackground": color("--selected", "#3a3d41"),
      "editor.selectionHighlightBackground": color("--accent-soft", "#264f78"),
      "editorIndentGuide.background1": color("--border", fallback.border),
      "editorIndentGuide.activeBackground1": color(
        "--border-strong",
        fallback.strong,
      ),
      "editorGutter.background": background,
      "editorError.foreground": alert.error,
      "editorError.border": alert.error,
      "editorWarning.foreground": alert.warning,
      "editorWarning.border": alert.warning,
      "editorInfo.foreground": alert.info,
      "editorInfo.border": alert.info,
      "editorGutter.modifiedBackground": alert.info,
      "editorOverviewRuler.errorForeground": alert.error,
      "editorOverviewRuler.warningForeground": alert.warning,
      "editorOverviewRuler.infoForeground": alert.info,
      "editorBracketMatch.background": color("--accent-soft", "#0064001a"),
      "editorBracketMatch.border": color("--accent", fallback.accent),
      "editorWidget.background": color("--surface-strong", background),
      "editorWidget.foreground": text,
      "editorWidget.border": color("--border-strong", fallback.strong),
      "editorSuggestWidget.background": color("--surface-strong", background),
      "editorSuggestWidget.border": color("--border", fallback.border),
      "editorSuggestWidget.foreground": text,
      "editorSuggestWidget.highlightForeground": color(
        "--accent",
        fallback.accent,
      ),
      "editorSuggestWidget.selectedBackground": color("--selected", "#062f4a"),
      "editorHoverWidget.background": color("--surface-strong", background),
      "editorHoverWidget.border": color("--border", fallback.border),
      // The context menu draws its background and border from menu.*, while
      // hovering a row uses the list.* hover colors.
      "menu.background": color("--surface-strong", background),
      "menu.foreground": text,
      "menu.border": color("--border-strong", fallback.strong),
      "menu.selectionBackground": color("--accent-soft", "#264f78"),
      "menu.selectionForeground": text,
      "menu.selectionBorder": color("--accent-border", fallback.accent),
      "menu.separatorBackground": color("--border-strong", fallback.strong),
      "list.hoverBackground": color("--selected", "#2a2d2e"),
      "list.hoverForeground": text,
      "list.activeSelectionBackground": color("--accent-soft", "#04395e"),
      "list.activeSelectionForeground": text,
      "list.inactiveSelectionBackground": color("--selected", "#37373d"),
      "list.inactiveSelectionForeground": text,
      "input.background": background,
      "input.border": color("--border", fallback.border),
      focusBorder: color("--accent", fallback.accent),
      "scrollbarSlider.background": color("--border-strong", "#79797966"),
      "scrollbarSlider.hoverBackground": color("--accent-border", "#646464b3"),
      "scrollbarSlider.activeBackground": color("--accent", fallback.accent),
    },
  };
}

export interface SettingsJsonMonacoEditorProps {
  value: string;
  /**
   * Bumped only when `value` is replaced externally. Editor typing keeps the
   * model as the source of truth, so a delayed render of an older `value`
   * cannot overwrite newer edits.
   */
  valueRevision?: number;
  mode: ThemeMode;
  onChange: (value: string) => void;
  /** Semantic problems from the same parse that gates Apply. */
  issues?: readonly SettingsValidationIssue[];
  /** Bump to move the caret to the first problem. */
  revealRequest?: number;
  /** Focus can be used to put the caret in the document on open. */
  ariaLabel?: string;
}

function applyDiagnostics(
  editor: monaco.editor.IStandaloneCodeEditor,
  issues: readonly SettingsValidationIssue[],
) {
  const model = editor.getModel();
  if (!model) return;
  monaco.editor.setModelMarkers(
    model,
    SETTINGS_MARKER_OWNER,
    markersForIssues(model, issues),
  );
}

/**
 * The settings.json editor. Loaded only by the Settings JSON route, so Monaco
 * never reaches another page or settings tab. Its chrome and JSON syntax
 * colors follow the theme actually painted on the page, so switching palette
 * or light/dark restyles it too.
 */
export default function SettingsJsonMonacoEditor({
  value,
  valueRevision = 0,
  mode,
  onChange,
  issues = [],
  revealRequest = 0,
  ariaLabel = "settings.json document",
}: SettingsJsonMonacoEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initialValueRef = useRef(value);
  const initialModeRef = useRef(mode);
  // Only an external replacement revision may replace the model text.
  const appliedValueRevisionRef = useRef(valueRevision);
  const issuesRef = useRef(issues);
  issuesRef.current = issues;
  const ariaLabelRef = useRef(ariaLabel);

  // After the editor has settled, ask the service worker to keep this
  // build's editor assets. The chunks, worker, stylesheet and font are in
  // the browser's own HTTP cache by now, so the worker copies them instead
  // of downloading a second time, and the next open loads from the device.
  // Not fatal if there is no worker or manifest (the dev server).
  useEffect(() => {
    if (editorCacheWarmed) return;
    const handle = setTimeout(() => {
      editorCacheWarmed = true;
      warmEditorAssetCache();
    }, 3000);
    return () => clearTimeout(handle);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    monaco.editor.defineTheme(
      DRAFT_THEME,
      buildDraftTheme(
        readRootThemeTokens(initialModeRef.current),
        initialModeRef.current,
      ),
    );
    const model = monaco.editor.createModel(
      initialValueRef.current,
      "json",
      monaco.Uri.parse(
        `inmemory://veolms/settings-document-${Date.now()}.json`,
      ),
    );
    // Register before creating the editor: the color contribution decides once,
    // when it starts, whether the language has any color provider. Registering
    // afterwards leaves the first document without swatches until an edit.
    // Monaco's own JSON provider only understands hex literals; this one uses
    // the same parser as Apply, so `rgb()`, `hsl()` and color names get the
    // inline swatch, the hover picker and a selection of replacement formats.
    const colorProvider = monaco.languages.registerColorProvider("json", {
      provideDocumentColors: provideSettingsDocumentColors,
      provideColorPresentations: provideSettingsColorPresentations,
    });
    const editor = monaco.editor.create(container, {
      model,
      theme: DRAFT_THEME,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 18,
      lineHeight: 26,
      tabSize: 2,
      scrollBeyondLastLine: false,
      wordWrap: "on",
      renderLineHighlight: "line",
      folding: true,
      glyphMargin: false,
      lineNumbersMinChars: 3,
      padding: { top: 10, bottom: 10 },
      fixedOverflowWidgets: true,
      // The context menu is hosted in a shadow root by default, outside the
      // element that carries the theme's CSS variables, so it painted
      // transparent. Keeping widgets in the light DOM lets the theme colors
      // reach the menu.
      useShadowDOM: false,
      // Auto-closing pairs add stray characters inside JSON strings, and in
      // Monaco 0.58 the bracket-balance check can read token data that is
      // still settling after a whole-document paste. This file is mostly
      // pasted and edited in place, so no auto-closing is the safer default.
      autoClosingBrackets: "never",
      autoClosingQuotes: "never",
      autoClosingOvertype: "never",
      autoSurround: "never",
      ariaLabel: ariaLabelRef.current,
    });
    editorRef.current = editor;
    applyDiagnostics(editor, issuesRef.current);
    const subscription = model.onDidChangeContent(() => {
      onChangeRef.current(model.getValue());
    });
    return () => {
      subscription.dispose();
      colorProvider.dispose();
      editor.dispose();
      model.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (valueRevision === appliedValueRevisionRef.current) return;
    appliedValueRevisionRef.current = valueRevision;
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    if (!model || model.getValue() === value) return;
    model.setValue(value);
  }, [value, valueRevision]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    applyDiagnostics(editor, issues);
  }, [issues]);

  // The header's problem count is a button. Bumping the request moves the
  // caret to the first squiggle, which is also where the gutter marker is.
  useEffect(() => {
    if (!revealRequest) return;
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;
    const languageId = model.getLanguageId();
    const [first] = monaco.editor
      .getModelMarkers({ resource: model.uri })
      .filter(
        (marker) =>
          marker.owner === SETTINGS_MARKER_OWNER || marker.owner === languageId,
      )
      .sort(
        (left, right) =>
          left.startLineNumber - right.startLineNumber ||
          left.startColumn - right.startColumn ||
          left.endLineNumber - right.endLineNumber ||
          left.endColumn - right.endColumn,
      );
    if (!first) return;
    editor.setPosition({
      lineNumber: first.startLineNumber,
      column: first.startColumn,
    });
    editor.revealLineInCenter(first.startLineNumber);
    editor.focus();
  }, [revealRequest]);

  // The root's data attributes or inline custom properties change whenever a
  // palette, light/dark choice, or custom theme does. Re-read the live colors
  // and repaint Monaco, coalescing bursts (such as preview scrolling) to one
  // frame.
  useEffect(() => {
    if (!editorRef.current) return;
    let frame = 0;
    const applyTheme = () => {
      frame = 0;
      monaco.editor.defineTheme(
        DRAFT_THEME,
        buildDraftTheme(readRootThemeTokens(mode), mode),
      );
      monaco.editor.setTheme(DRAFT_THEME);
    };
    applyTheme();
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(applyTheme);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        "data-theme",
        "data-palette",
        "data-custom-theme",
        "style",
      ],
    });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [mode]);

  return (
    <div
      ref={containerRef}
      className="settings-json-editor min-h-0 w-full flex-1 overflow-hidden bg-(--surface)"
    />
  );
}
