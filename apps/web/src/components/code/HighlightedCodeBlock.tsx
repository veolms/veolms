import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { cn } from "../../lib/utils";
import { whenNear } from "../../lib/whenNear";
import { detectLanguage, languageLabel } from "./detectLanguage";
import { hasQuietParts, quietCodeLines } from "./quietCodeParts";
import { LAB_CODE_THEME } from "./labCodePalette";
import { maySessionBe, terminalSession } from "./terminalSession";
import {
  cachedTokens,
  highlightCode,
  resolveShikiLanguage,
  useResolvedCodeTheme,
  type HighlightedToken,
} from "./shikiTokens";

/**
 * A fenced code block with syntax colours (Shiki, loaded on first use, one
 * language at a time) and a Copy button. Discussions and chat both show
 * code with it, so the two look and colour code the same way.
 */

/** The code card's frame; the notes editor draws its code in the same one. */
export const CODE_BLOCK_FRAME_CLASS =
  "group/code relative overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--canvas)_82%,#111827)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_10%,transparent)]";
/** The frame in the quiet look of lesson notes: a faint wash, no edge. */
const CODE_BLOCK_QUIET_FRAME_CLASS =
  "group/code relative overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--text)_5%,transparent)]";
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
  /**
   * The quiet look of lesson notes in the ideas look: no bar across the
   * top, and Copy shown on hover or keyboard focus. Code keeps its syntax
   * colours; a plain terminal session has its commands coloured as shell.
   */
  quiet?: boolean;
  /**
   * With `quiet`: Copy stands in a column of its own, so it never lies over
   * the code, and shows by itself where nothing can hover.
   */
  copyBeside?: boolean;
  /** The coding labs' colours instead of GitHub's (lesson notes). */
  labColours?: boolean;
}

export function HighlightedCodeBlock({
  code,
  language,
  className = "my-3",
  wrap = false,
  fileName,
  lineNumbers = false,
  quiet = false,
  copyBeside = false,
  labColours = false,
}: HighlightedCodeBlockProps) {
  const pageTheme = useResolvedCodeTheme();
  const theme = labColours ? LAB_CODE_THEME : pageTheme;
  // The colours keep the code they were made for: a block given new code
  // shows it uncoloured, not the old code, until its colours come in.
  const [coloured, setColoured] = useState<{
    code: string;
    lines: HighlightedToken[][];
  } | null>(null);
  const tokens = coloured?.code === code ? coloured.lines : null;
  const [copied, setCopied] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  // A block without a language name is coloured by what it looks like.
  const detected = useMemo(
    () => (language ? undefined : detectLanguage(code)),
    [code, language],
  );
  const resolvedLanguage = resolveShikiLanguage(language || detected);
  const label = languageLabel(
    language || (detected && resolvedLanguage ? detected : "text"),
  );
  // Lesson notes: a plain or shell block of prompts and output is a
  // terminal session.
  const session = useMemo(
    () =>
      (quiet || labColours) && maySessionBe(resolvedLanguage)
        ? terminalSession(code)
        : null,
    [quiet, labColours, resolvedLanguage, code],
  );

  useEffect(() => {
    let active = true;
    // A session's commands are coloured as shell, all together.
    const shell = session
      ? session
          .map((line) => ("command" in line ? line.command : ""))
          .join("\n")
      : null;
    const source = shell ?? code;
    const grammar =
      shell === null ? resolvedLanguage : (resolvedLanguage ?? "bash");
    if (!grammar) {
      setColoured(null);
      return undefined;
    }
    // Its prompts are grey and its output keeps the text colour.
    const place = (coloured: HighlightedToken[][]) =>
      session
        ? session.map((line, index) =>
            "command" in line
              ? [
                  { content: line.prompt, color: "var(--muted)" },
                  ...(coloured[index] ?? []),
                ]
              : [{ content: line.output }],
          )
        : coloured;

    const colour = () =>
      void highlightCode(source, grammar, theme).then((nextTokens) => {
        if (active) setColoured({ code, lines: place(nextTokens) });
      });
    const known = cachedTokens(source, grammar, theme);
    if (known) {
      setColoured({ code, lines: place(known) });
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
  }, [code, resolvedLanguage, theme, session]);

  const copyCode = async () => {
    await navigator.clipboard?.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  if (quiet) {
    // Until the colours come in, strings and comments are grey.
    const lines: { text: string; quiet: boolean; style?: CSSProperties }[][] =
      tokens
        ? tokens.map((line) =>
            line.map((token) => ({
              text: token.content,
              quiet: false,
              style: tokenStyle(token),
            })),
          )
        : hasQuietParts(language || detected)
          ? quietCodeLines(code)
          : code.split("\n").map((line) => [{ text: line, quiet: false }]);
    return (
      <div
        ref={frameRef}
        className={cn(
          CODE_BLOCK_QUIET_FRAME_CLASS,
          copyBeside && "grid grid-cols-[minmax(0,1fr)_auto]",
          className,
        )}
      >
        {fileName ? (
          <p className="px-6 pt-4 font-mono text-xs text-(--muted)">
            {fileName}
          </p>
        ) : null}
        <button
          type="button"
          onClick={copyCode}
          aria-label={copyBeside ? "Copy" : undefined}
          className={cn(
            "inline-flex items-center rounded-md text-(--muted) opacity-0 transition-opacity group-hover/code:opacity-100 hover:text-(--text) focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-(--accent)",
            copyBeside
              ? "col-start-2 row-start-1 size-11 justify-center [@media(hover:none)]:opacity-100"
              : "absolute top-2.5 right-2.5 h-7 gap-1.5 bg-(--canvas) px-2 text-[11px] font-medium",
          )}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copyBeside ? (
            <span role="status" className="sr-only">
              {copied ? "Copied" : ""}
            </span>
          ) : copied ? (
            "Copied"
          ) : (
            "Copy"
          )}
        </button>
        <pre
          className={cn(
            "max-w-full px-6 py-5 font-mono text-[0.86em] leading-[1.75]",
            fileName && "pt-2",
            copyBeside && "col-start-1 row-start-1 pr-2",
            wrap
              ? "[overflow-wrap:anywhere] whitespace-pre-wrap"
              : "overflow-x-auto [overflow-wrap:normal] [scrollbar-width:thin]",
          )}
        >
          <code>
            {lines.map((line, lineIndex) => {
              const text = line.map((part, partIndex) => (
                <span
                  key={partIndex}
                  className={part.quiet ? "text-(--muted)" : undefined}
                  style={part.style}
                >
                  {part.text}
                </span>
              ));
              return lineNumbers ? (
                <span
                  key={lineIndex}
                  className={cn("flex", !wrap && "w-max min-w-full")}
                >
                  <span
                    aria-hidden="true"
                    className="shrink-0 pr-4 text-right text-(--muted) tabular-nums select-none"
                  >
                    {lineIndex + 1}
                  </span>
                  <span className="min-w-0 flex-1">{text}</span>
                </span>
              ) : (
                <span key={lineIndex} className="block min-h-[1.75em]">
                  {text}
                </span>
              );
            })}
          </code>
        </pre>
      </div>
    );
  }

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
              <span key={tokenIndex} style={tokenStyle(token)}>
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

function tokenStyle(token: HighlightedToken): CSSProperties {
  return {
    color: token.color,
    // fontStyle is a set of flags: 1 italic, 2 bold.
    fontStyle: (token.fontStyle ?? 0) & 1 ? "italic" : undefined,
    fontWeight: (token.fontStyle ?? 0) & 2 ? 700 : undefined,
  };
}

function fallbackTokens(code: string): HighlightedToken[][] {
  return code
    .split("\n")
    .map((line) => [{ content: line, color: "currentColor" }]);
}
