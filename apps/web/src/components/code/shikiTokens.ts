import { LAB_CODE_THEME, labCodeTheme } from "./labCodePalette";
import type {
  DynamicImportLanguageRegistration,
  GrammarState,
  HighlighterCore,
} from "@shikijs/core";
import { useEffect, useState } from "react";

/**
 * Shiki colours for code, loaded on first use, one language at a time. The
 * code card (discussions, chat, the notes reader) and the notes editor
 * colour with these, so code looks the same everywhere.
 */

export type CodeTheme = "github-dark" | "github-light" | typeof LAB_CODE_THEME;

export interface HighlightedToken {
  content: string;
  color?: string;
  fontStyle?: number;
}

export type ShikiLanguage = keyof typeof LANGUAGE_LOADERS;

const SUPPORTED_LANGUAGES = new Map<string, ShikiLanguage>([
  ["bash", "bash"],
  ["c", "c"],
  ["cpp", "cpp"],
  ["c++", "cpp"],
  ["csharp", "csharp"],
  ["cs", "csharp"],
  ["css", "css"],
  ["dockerfile", "dockerfile"],
  ["go", "go"],
  ["html", "html"],
  ["java", "java"],
  ["javascript", "javascript"],
  ["js", "javascript"],
  ["jsx", "jsx"],
  ["json", "json"],
  ["markdown", "markdown"],
  ["md", "markdown"],
  ["php", "php"],
  ["python", "python"],
  ["py", "python"],
  ["rust", "rust"],
  ["rs", "rust"],
  ["ruby", "ruby"],
  ["rb", "ruby"],
  ["scss", "scss"],
  ["shell", "shellscript"],
  ["sh", "shellscript"],
  ["sql", "sql"],
  ["tsx", "tsx"],
  ["typescript", "typescript"],
  ["ts", "typescript"],
  ["swift", "swift"],
  ["toml", "toml"],
  ["xml", "xml"],
  ["yaml", "yaml"],
  ["yml", "yaml"],
] as const);

const LANGUAGE_LOADERS = {
  bash: () => import("@shikijs/langs/bash"),
  c: () => import("@shikijs/langs/c"),
  cpp: () => import("@shikijs/langs/cpp"),
  csharp: () => import("@shikijs/langs/csharp"),
  css: () => import("@shikijs/langs/css"),
  dockerfile: () => import("@shikijs/langs/dockerfile"),
  go: () => import("@shikijs/langs/go"),
  html: () => import("@shikijs/langs/html"),
  java: () => import("@shikijs/langs/java"),
  javascript: () => import("@shikijs/langs/javascript"),
  json: () => import("@shikijs/langs/json"),
  jsx: () => import("@shikijs/langs/jsx"),
  markdown: () => import("@shikijs/langs/markdown"),
  php: () => import("@shikijs/langs/php"),
  python: () => import("@shikijs/langs/python"),
  rust: () => import("@shikijs/langs/rust"),
  ruby: () => import("@shikijs/langs/ruby"),
  scss: () => import("@shikijs/langs/scss"),
  shellscript: () => import("@shikijs/langs/shellscript"),
  sql: () => import("@shikijs/langs/sql"),
  tsx: () => import("@shikijs/langs/tsx"),
  typescript: () => import("@shikijs/langs/typescript"),
  swift: () => import("@shikijs/langs/swift"),
  toml: () => import("@shikijs/langs/toml"),
  xml: () => import("@shikijs/langs/xml"),
  yaml: () => import("@shikijs/langs/yaml"),
} satisfies Record<string, DynamicImportLanguageRegistration>;

/** Shiki's name for a language name or alias; none for one it cannot colour. */
export function resolveShikiLanguage(language?: string) {
  return language ? SUPPORTED_LANGUAGES.get(language.toLowerCase()) : undefined;
}

// Every different code adds an entry, so the oldest go once the cached code
// passes this many characters.
const TOKEN_CACHE_CHARACTERS = 1_000_000;
const tokenCache = new Map<string, HighlightedToken[][]>();
let cachedCharacters = 0;
const tokenKey = (code: string, language: ShikiLanguage, theme: CodeTheme) =>
  `${theme}\0${language}\0${code}`;
const languageLoads = new Map<ShikiLanguage, Promise<void>>();
let highlighterPromise: Promise<HighlighterCore> | null = null;

/** Colours already worked out for this code, without waiting. */
export function cachedTokens(
  code: string,
  language: ShikiLanguage,
  theme: CodeTheme,
) {
  return tokenCache.get(tokenKey(code, language, theme));
}

/** The code's lines as coloured runs; plain lines if Shiki fails. */
export async function highlightCode(
  code: string,
  language: ShikiLanguage,
  theme: CodeTheme,
): Promise<HighlightedToken[][]> {
  const key = tokenKey(code, language, theme);
  const cached = tokenCache.get(key);
  if (cached) return cached;
  try {
    const highlighter = await highlighterFor(language);
    const result = highlighter.codeToTokens(code, {
      lang: language,
      theme,
    });
    const highlighted = result.tokens as HighlightedToken[][];
    if (!tokenCache.has(key)) cachedCharacters += key.length;
    tokenCache.set(key, highlighted);
    for (const oldest of tokenCache.keys()) {
      if (cachedCharacters <= TOKEN_CACHE_CHARACTERS || oldest === key) break;
      tokenCache.delete(oldest);
      cachedCharacters -= oldest.length;
    }
    return highlighted;
  } catch {
    return code.split("\n").map((line) => [{ content: line }]);
  }
}

/** Where Shiki's grammar stands after some lines; colouring goes on from it. */
export type CodeGrammarState = GrammarState;

/** Same grammar state: the lines after it colour the same from either. */
export function sameGrammarState(
  a: CodeGrammarState | undefined,
  b: CodeGrammarState | undefined,
) {
  if (!a || !b) return a === b;
  const stackA = a.getInternalStack();
  const stackB = b.getInternalStack();
  return Boolean(stackA && stackB && stackA.equals(stackB));
}

/** Shiki, with the language loaded, ready to colour without waiting. */
export async function highlighterFor(language: ShikiLanguage) {
  const highlighter = await getHighlighter();
  if (!highlighter.getLoadedLanguages().includes(language)) {
    let load = languageLoads.get(language);
    if (!load) {
      load = LANGUAGE_LOADERS[language]()
        .then(({ default: lang }) => highlighter.loadLanguage(lang))
        .catch((error: unknown) => {
          // A failed load (offline, a new build) is tried again next time.
          languageLoads.delete(language);
          throw error;
        });
      languageLoads.set(language, load);
    }
    await load;
  }
  return highlighter;
}

/** The languages kept for offline reading; any other shows as plain text. */
const OFFLINE_LANGUAGES: ShikiLanguage[] = [
  "bash",
  "css",
  "html",
  "javascript",
  "json",
  "jsx",
  "tsx",
  "typescript",
];

/** Fetches the engine, the themes and those languages ahead of use. */
export async function preloadCodeColours() {
  const results = await Promise.allSettled(
    OFFLINE_LANGUAGES.map(highlighterFor),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}

/**
 * Some lines of a longer code, coloured from where the grammar stood after
 * the lines before them, with where it stands after them. Colouring a long
 * code a few lines at a time gives the same colours as all at once.
 */
export function highlightLines(
  highlighter: HighlighterCore,
  lines: string,
  language: ShikiLanguage,
  theme: CodeTheme,
  grammarState: CodeGrammarState | undefined,
) {
  const result = highlighter.codeToTokens(lines, {
    lang: language,
    theme,
    grammarState,
  });
  return {
    tokens: result.tokens as HighlightedToken[][],
    grammarState: result.grammarState,
  };
}

function getHighlighter() {
  if (highlighterPromise) return highlighterPromise;
  highlighterPromise = Promise.all([
    import("@shikijs/core"),
    import("@shikijs/engine-javascript"),
    import("@shikijs/themes/github-dark"),
    import("@shikijs/themes/github-light"),
  ]).then(
    ([
      { createHighlighterCore },
      { createJavaScriptRegexEngine },
      dark,
      light,
    ]) =>
      createHighlighterCore({
        engine: createJavaScriptRegexEngine(),
        langs: [],
        themes: [dark.default, light.default, labCodeTheme],
      }),
  );
  // Tried again next time, as a language is.
  highlighterPromise.catch(() => {
    highlighterPromise = null;
  });
  return highlighterPromise;
}

/** The code theme that goes with the page's light or dark look now. */
export function currentCodeTheme(): CodeTheme {
  return typeof document !== "undefined" &&
    document.documentElement.dataset.theme === "light"
    ? "github-light"
    : "github-dark";
}

/** Calls back with the new code theme whenever the page's look changes. */
export function watchCodeTheme(onChange: (theme: CodeTheme) => void) {
  const root = document.documentElement;
  const observer = new MutationObserver(() => onChange(currentCodeTheme()));
  observer.observe(root, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}

/** The code theme, kept up to date as the page's look changes. */
export function useResolvedCodeTheme() {
  const [theme, setTheme] = useState(currentCodeTheme);
  useEffect(() => watchCodeTheme(setTheme), []);
  return theme;
}
