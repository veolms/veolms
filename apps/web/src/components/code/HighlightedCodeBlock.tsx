import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import type {
  DynamicImportLanguageRegistration,
  HighlighterCore,
} from "@shikijs/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { cn } from "../../lib/utils";
import { whenNear } from "../../lib/whenNear";
import { detectLanguage, languageLabel } from "./detectLanguage";

/**
 * A fenced code block with syntax colours (Shiki, loaded on first use, one
 * language at a time) and a Copy button. Discussions and chat both show
 * code with it, so the two look and colour code the same way.
 */

/** The code card's frame; the notes editor draws its code in the same one. */
export const CODE_BLOCK_FRAME_CLASS =
  "group/code relative overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--canvas)_82%,#111827)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent)]";
/** The bar across the top of the card, with the language name. */
export const CODE_BLOCK_HEADER_CLASS =
  "flex h-9 items-center justify-between border-b px-3 [border-color:color-mix(in_srgb,var(--text)_8%,transparent)]";
/** The language name in that bar. */
export const CODE_BLOCK_LABEL_CLASS = "font-mono text-[11px] text-(--muted)";
/** The file name in that bar, before the language name. */
export const CODE_BLOCK_FILE_NAME_CLASS =
  "min-w-0 truncate font-mono text-xs font-medium text-(--text)";
/** The line-number column beside the code; one number per line. */
export const CODE_BLOCK_GUTTER_CLASS =
  "shrink-0 select-none pr-4 text-right font-mono text-[13px] leading-6 text-(--muted) tabular-nums";

interface HighlightedCodeBlockProps {
  code: string;
  language?: string;
  /** Spacing and alignment where it is shown (default: a discussion post's). */
  className?: string;
  /** Long lines wrap instead of scrolling sideways (lesson notes). */
  wrap?: boolean;
  /** Shown in the header before the language name (lesson notes). */
  fileName?: string;
  /** A number on each line, not copied by Copy (lesson notes). */
  lineNumbers?: boolean;
}

interface HighlightedToken {
  content: string;
  color?: string;
  fontStyle?: number;
}

export function HighlightedCodeBlock({
  code,
  language,
  className = "my-3",
  wrap = false,
  fileName,
  lineNumbers = false,
}: HighlightedCodeBlockProps) {
  const theme = useResolvedCodeTheme();
  const [tokens, setTokens] = useState<HighlightedToken[][] | null>(null);
  const [copied, setCopied] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  // A block without a language name is coloured by what it looks like.
  const detected = useMemo(
    () => (language ? undefined : detectLanguage(code)),
    [code, language],
  );
  const resolvedLanguage = resolveLanguage(language || detected);
  const label = languageLabel(
    language || (detected && resolvedLanguage ? detected : "text"),
  );

  useEffect(() => {
    let active = true;
    if (!resolvedLanguage) {
      setTokens(null);
      return undefined;
    }

    const colour = () =>
      void highlightCode(code, resolvedLanguage, theme).then((nextTokens) => {
        if (active) setTokens(nextTokens);
      });
    const known = tokenCache.get(tokenKey(code, resolvedLanguage, theme));
    if (known) {
      setTokens(known);
      return undefined;
    }
    // As it comes near the screen: colouring every block of a long chat at
    // once held the page for seconds on a phone. Uncoloured it is as tall
    // and as wide.
    const stopWaiting = frameRef.current
      ? whenNear(frameRef.current, colour)
      : (colour(), undefined);
    return () => {
      active = false;
      stopWaiting?.();
    };
  }, [code, resolvedLanguage, theme]);

  const copyCode = async () => {
    await navigator.clipboard?.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div ref={frameRef} className={cn(CODE_BLOCK_FRAME_CLASS, className)}>
      <div className={CODE_BLOCK_HEADER_CLASS}>
        <span className="flex min-w-0 items-center gap-2">
          {fileName ? (
            <span className={CODE_BLOCK_FILE_NAME_CLASS}>{fileName}</span>
          ) : null}
          <span className={CODE_BLOCK_LABEL_CLASS}>{label}</span>
        </span>
        <button
          type="button"
          onClick={copyCode}
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre
        className={cn(
          "max-w-full p-3 font-mono text-[13px] leading-6",
          wrap
            ? "[overflow-wrap:anywhere] whitespace-pre-wrap"
            : "overflow-x-auto [overflow-wrap:normal] [scrollbar-width:thin]",
        )}
      >
        <code>
          {(tokens ?? fallbackTokens(code)).map((line, lineIndex) => {
            const text = line.map((token, tokenIndex) => (
              <span
                key={tokenIndex}
                style={{
                  color: token.color,
                  fontStyle: token.fontStyle === 1 ? "italic" : undefined,
                  fontWeight: token.fontStyle === 2 ? 700 : undefined,
                }}
              >
                {token.content}
              </span>
            ));
            // With numbers, a line is one row: its number stays beside its
            // first visual line when a long line wraps.
            return lineNumbers ? (
              <span
                key={lineIndex}
                className={cn("flex min-h-6", !wrap && "w-max min-w-full")}
              >
                <span aria-hidden="true" className={CODE_BLOCK_GUTTER_CLASS}>
                  {lineIndex + 1}
                </span>
                <span className="min-w-0 flex-1">{text}</span>
              </span>
            ) : (
              <span key={lineIndex} className="block min-h-6">
                {text}
              </span>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

type DiscussionShikiLanguage = keyof typeof DISCUSSION_LANGUAGE_LOADERS;

const SUPPORTED_LANGUAGES = new Map<string, DiscussionShikiLanguage>([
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

const DISCUSSION_LANGUAGE_LOADERS = {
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

function resolveLanguage(language?: string) {
  return language ? SUPPORTED_LANGUAGES.get(language.toLowerCase()) : undefined;
}

const tokenCache = new Map<string, HighlightedToken[][]>();
const tokenKey = (
  code: string,
  language: DiscussionShikiLanguage,
  theme: string,
) => `${theme}\0${language}\0${code}`;
const languageLoads = new Map<DiscussionShikiLanguage, Promise<void>>();
let highlighterPromise: Promise<HighlighterCore> | null = null;

async function highlightCode(
  code: string,
  language: DiscussionShikiLanguage,
  theme: string,
) {
  const key = tokenKey(code, language, theme);
  const cached = tokenCache.get(key);
  if (cached) return cached;
  try {
    const highlighter = await getDiscussionHighlighter();
    if (!highlighter.getLoadedLanguages().includes(language)) {
      let load = languageLoads.get(language);
      if (!load) {
        load = DISCUSSION_LANGUAGE_LOADERS[language]().then(
          ({ default: lang }) => highlighter.loadLanguage(lang),
        );
        languageLoads.set(language, load);
      }
      await load;
    }
    const result = highlighter.codeToTokens(code, {
      lang: language,
      theme,
    });
    const highlighted = result.tokens as HighlightedToken[][];
    tokenCache.set(key, highlighted);
    return highlighted;
  } catch {
    return code.split("\n").map((line) => [{ content: line }]);
  }
}

function getDiscussionHighlighter() {
  highlighterPromise ??= Promise.all([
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
        themes: [dark.default, light.default],
      }),
  );
  return highlighterPromise;
}

function fallbackTokens(code: string): HighlightedToken[][] {
  return code
    .split("\n")
    .map((line) => [{ content: line, color: "currentColor" }]);
}

function useResolvedCodeTheme() {
  const [theme, setTheme] = useState(() =>
    typeof document !== "undefined" &&
    document.documentElement.dataset.theme === "light"
      ? "github-light"
      : "github-dark",
  );

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() =>
      setTheme(root.dataset.theme === "light" ? "github-light" : "github-dark"),
    );
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}
