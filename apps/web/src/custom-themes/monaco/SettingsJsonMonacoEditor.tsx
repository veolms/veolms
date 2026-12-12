import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor/editor/editor.api";
import { jsonDefaults } from "monaco-editor/languages/features/json/register";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";

import type { ThemeTokenSet } from "@veolms/contracts/theme";

import { readRootThemeTokens } from "../paletteTokens";
import { getSettingsEditorJsonSchema } from "../settingsDocument";
import { parseThemeColor, type ThemeMode } from "../themeKit";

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
  schemas: [
    {
      uri: "inmemory://veolms/settings-editor.schema.json",
      fileMatch: ["*"],
      schema: settingsSchema,
    },
  ],
});

const DRAFT_THEME = "veolms-theme-draft";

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
  mode: ThemeMode;
  onChange: (value: string) => void;
  /** Focus can be used to put the caret in the document on open. */
  ariaLabel?: string;
}

/**
 * The settings.json editor. Loaded only by the Settings JSON route, so Monaco
 * never reaches another page or settings tab. Its chrome and JSON syntax
 * colors follow the theme actually painted on the page, so switching palette
 * or light/dark restyles it too.
 */
export default function SettingsJsonMonacoEditor({
  value,
  mode,
  onChange,
  ariaLabel = "settings.json document",
}: SettingsJsonMonacoEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initialValueRef = useRef(value);
  const initialModeRef = useRef(mode);
  const ariaLabelRef = useRef(ariaLabel);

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
      monaco.Uri.parse(`inmemory://veolms/settings-${Date.now()}.json`),
    );
    const editor = monaco.editor.create(container, {
      model,
      theme: DRAFT_THEME,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 12.5,
      lineHeight: 20,
      tabSize: 2,
      scrollBeyondLastLine: false,
      wordWrap: "on",
      renderLineHighlight: "line",
      folding: true,
      glyphMargin: false,
      lineNumbersMinChars: 3,
      padding: { top: 10, bottom: 10 },
      fixedOverflowWidgets: true,
      ariaLabel: ariaLabelRef.current,
    });
    editorRef.current = editor;
    const subscription = model.onDidChangeContent(() => {
      onChangeRef.current(model.getValue());
    });
    return () => {
      subscription.dispose();
      editor.dispose();
      model.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    if (model && model.getValue() !== value) model.setValue(value);
  }, [value]);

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
      className="h-[min(60vh,34rem)] min-h-72 w-full overflow-hidden rounded-lg border border-(--border-strong) bg-(--surface)"
    />
  );
}
