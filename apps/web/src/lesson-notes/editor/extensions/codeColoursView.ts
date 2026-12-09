import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  highlighterFor,
  highlightLines,
  resolveShikiLanguage,
  sameGrammarState,
  type HighlightedToken,
} from "../../../components/code/shikiTokens";
import { LAB_CODE_THEME } from "../../../components/code/labCodePalette";
import {
  sessionLineTokens,
  shellLine,
} from "../../../components/code/terminalSession";
import {
  CODE_BLOCK,
  codeBlockGrammar,
  codeBlockSession,
  codeColoursKey,
  tokenDecorations,
  type BlockMemo,
  type CodeColoursMeta,
} from "./codeColoursState";
import {
  clearPaint,
  newPaint,
  paintIsStale,
  paintLines,
  realignPaint,
  setPaintWindow,
  type BlockPaint,
} from "./codeHighlights";
import { alignLines, lineAt, lineStartsOf, realign } from "./codeLines";

/**
 * The colouring itself, off the key path: after a pause, the waiting
 * blocks are coloured step by step; the colours are painted for the lines
 * on screen and follow scrolling; a block whose text ProseMirror rewrote
 * is painted again from its stored colours on the next frame.
 */

/** Lines coloured in one step: about 10ms of Shiki for JavaScript. */
const CHUNK_LINES = 50;
/** Lines painted above and below the screen, so a short scroll is ready. */
const MARGIN_LINES = 20;

/** Lets the browser handle keys and paint before the next step. */
function nextTask() {
  const scheduler = (
    globalThis as { scheduler?: { yield?: () => Promise<void> } }
  ).scheduler;
  return scheduler?.yield
    ? scheduler.yield()
    : new Promise<void>((resolve) => window.setTimeout(resolve, 0));
}

/**
 * Where colouring must start and where, past it, the old colours can be
 * kept: lines from `first` to `last` changed (by text or by an edit that
 * left the same text). `last` is -1 when lines were added or removed.
 */
function changedLines(
  memo: BlockMemo,
  lines: readonly string[],
  lineStarts: readonly number[],
  contentStart: number,
) {
  const sameCount = memo.lines.length === lines.length;
  const { prefix, suffix } = alignLines(memo.lines, lines);
  let first = prefix;
  let last = lines.length - 1 - suffix;
  if (memo.dirty) {
    const from = lineAt(lineStarts, memo.dirty.from - contentStart);
    const to = lineAt(lineStarts, memo.dirty.to - contentStart);
    first = Math.min(first, from);
    if (sameCount) last = Math.max(last, to);
  }
  return { first, last: sameCount ? last : -1, sameCount };
}

/** The block's lines on screen, with a margin; none when it is off it. */
function visibleWindow(
  view: EditorView,
  pos: number,
  lineStarts: readonly number[],
) {
  const count = lineStarts.length;
  const dom = view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return { from: 0, to: 0 };
  const rect = dom.getBoundingClientRect();
  const top = Math.max(rect.top, 0);
  const bottom = Math.min(rect.bottom, window.innerHeight);
  if (bottom <= top || rect.height <= 0) return { from: 0, to: 0 };
  const x = rect.left + rect.width / 2;
  const lineAtY = (y: number) => {
    const found = view.posAtCoords({ left: x, top: y });
    return found
      ? lineAt(lineStarts, found.pos - (pos + 1))
      : Math.floor(((y - rect.top) / rect.height) * count);
  };
  return {
    from: Math.max(0, lineAtY(top + 1) - MARGIN_LINES),
    to: Math.min(count, lineAtY(bottom - 1) + 1 + MARGIN_LINES),
  };
}

export function colouringView(view: EditorView, delayMs: number) {
  let destroyed = false;
  let running = false;
  let timer: number | undefined;
  let livePaints = new Set<BlockPaint>();

  // Each block's lines, split once per document.
  let linesDoc: PmNode | null = null;
  const linesByPos = new Map<
    number,
    { lines: string[]; lineStarts: number[] }
  >();
  const linesOf = (pos: number, node: PmNode) => {
    if (linesDoc !== view.state.doc) {
      linesDoc = view.state.doc;
      linesByPos.clear();
    }
    let known = linesByPos.get(pos);
    if (!known) {
      const lines = node.textContent.split("\n");
      known = { lines, lineStarts: lineStartsOf(lines) };
      linesByPos.set(pos, known);
    }
    return known;
  };

  const send = (meta: CodeColoursMeta) => {
    if (destroyed) return;
    view.dispatch(
      view.state.tr
        .setMeta(codeColoursKey, meta)
        .setMeta("addToHistory", false),
    );
  };

  const schedule = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void colourPending(), delayMs);
  };

  /** Brings a block's paint in line with its text and the screen. */
  const refreshBlock = (pos: number, memo: BlockMemo, fresh: boolean) => {
    const node = view.state.doc.nodeAt(pos);
    if (node?.type.name !== CODE_BLOCK) return;
    const { lines, lineStarts } = linesOf(pos, node);
    const { from, to } = visibleWindow(view, pos, lineStarts);
    if (
      !fresh &&
      from === memo.paint.from &&
      to === memo.paint.to &&
      memo.paint.lines.length === lines.length
    ) {
      return;
    }
    // Rewritten text: every range may sit wrong, so all go.
    if (fresh) clearPaint(memo.paint, lines);
    else realignPaint(memo.paint, lines);
    setPaintWindow(
      view,
      memo.paint,
      pos + 1,
      lines,
      lineStarts,
      realign(memo.tokens, memo.lines, lines),
      from,
      to,
    );
  };

  // Work for the next frame, after ProseMirror and the React node view
  // have put the DOM in place: blocks whose text was rewritten are painted
  // again (lines changed since stay plain until the pause), and after a
  // scroll each block paints the lines that came on screen.
  let frame = 0;
  let checkStale = false;
  let followScreen = false;
  const onFrame = () => {
    frame = 0;
    const state = codeColoursKey.getState(view.state);
    if (destroyed || !state) return;
    // An input method owns the text now: wait for compositionend.
    if (view.composing) return;
    for (const [pos, memo] of state.memos) {
      const stale = checkStale && paintIsStale(memo.paint);
      if (stale || followScreen) refreshBlock(pos, memo, stale);
    }
    checkStale = false;
    followScreen = false;
  };
  const requestFrame = (stale: boolean) => {
    checkStale ||= stale;
    followScreen ||= !stale;
    frame ||= window.requestAnimationFrame(onFrame);
  };
  const onScroll = () => requestFrame(false);
  const onCompositionEnd = () => {
    requestFrame(true);
    requestFrame(false);
    if (codeColoursKey.getState(view.state)?.pending.length) schedule();
  };
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  view.dom.addEventListener("compositionend", onCompositionEnd);
  // While the editor is hidden (another part of the Edit lesson page is
  // shown), a scroll there leaves no line on screen to paint. Shown again,
  // the lines on screen are painted.
  const visibility =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting))
            requestFrame(false);
        });
  visibility?.observe(view.dom);

  /**
   * Colours one block step by step. False: stopped, because the text, the
   * language or the theme changed, an input method is composing, or the
   * editor closed; the block stays waiting.
   */
  const colourBlock = async (pos: number, doc: PmNode) => {
    const node = doc.nodeAt(pos);
    if (node?.type.name !== CODE_BLOCK) return true;
    if (view.composing) return false;
    const languageAttr = node.attrs.language as unknown;
    const language = codeBlockGrammar(node);
    // "done" then drops its memo, and with it its colours.
    if (!language) return true;
    // The labs' colours, as the reader shows them: one theme for light and
    // dark, so a change of look needs no new colours.
    const theme = LAB_CODE_THEME;
    const text = node.textContent;
    const { lines, lineStarts } = linesOf(pos, node);
    // A terminal session: the shell is given only its commands (prompts and
    // output blanked, so each colour lands on its own letters), and the
    // prompts come back grey and the output plain, as in the reader.
    const found = codeBlockSession(node);
    const session = found?.length === lines.length ? found : null;
    const source = session ? session.map(shellLine) : lines;
    // Colours made with or without a session are not the same colours.
    const memoLanguage = session ? `${language} session` : language;
    const contentStart = pos + 1;
    const chunkCount = Math.ceil(lines.length / CHUNK_LINES);

    const stored = codeColoursKey.getState(view.state)?.memos.get(pos);
    const paint = stored?.paint ?? newPaint();
    // Lines typed into since lose their stretched colours now.
    realignPaint(paint, lines);
    const old =
      stored?.language === memoLanguage && stored.theme === theme
        ? stored
        : undefined;
    const change = old && changedLines(old, lines, lineStarts, contentStart);
    let chunk =
      old && change
        ? Math.min(Math.floor(change.first / CHUNK_LINES), old.done)
        : 0;
    let states = (old?.states ?? [undefined]).slice(0, chunk + 1);
    let tokens = old
      ? realign(old.tokens, old.lines, lines)
      : new Array<readonly HighlightedToken[] | undefined>(lines.length);
    const shown = visibleWindow(view, pos, lineStarts);
    setPaintWindow(
      view,
      paint,
      contentStart,
      lines,
      lineStarts,
      tokens,
      shown.from,
      shown.to,
    );
    // Nothing changed: the lines on screen are painted from what is stored.
    if (
      old &&
      change &&
      change.first >= lines.length &&
      old.done >= chunkCount
    ) {
      return true;
    }

    let highlighter;
    try {
      highlighter = await highlighterFor(language);
    } catch {
      return true;
    }
    while (chunk < chunkCount) {
      await nextTask();
      if (destroyed || view.composing || view.state.doc !== doc) {
        return false;
      }
      const fromLine = chunk * CHUNK_LINES;
      const toLine = Math.min(lines.length, fromLine + CHUNK_LINES);
      const from = contentStart + (lineStarts[fromLine] ?? 0);
      const to =
        contentStart +
        (lineStarts[toLine - 1] ?? 0) +
        (lines[toLine - 1]?.length ?? 0);
      let result;
      try {
        result = highlightLines(
          highlighter,
          source.slice(fromLine, toLine).join("\n"),
          language,
          theme,
          states[chunk],
        );
      } catch {
        return true;
      }
      const lineTokens = session
        ? result.tokens.map((line, index) =>
            sessionLineTokens(session[fromLine + index]!, line),
          )
        : result.tokens;
      const built = tokenDecorations(lineTokens, from);
      // Runs that do not add up to the lines would colour the wrong letters.
      if (
        built.length !== to - from ||
        lineTokens.length !== toLine - fromLine
      ) {
        return true;
      }
      tokens = [...tokens];
      lineTokens.forEach((line, index) => {
        tokens[fromLine + index] = line;
      });
      states = [...states.slice(0, chunk + 1), result.grammarState];
      let done = chunk + 1;
      // Past the changed lines, the grammar is where it was before: the
      // colours after this step are still right.
      if (
        old &&
        change?.sameCount &&
        toLine > change.last &&
        done < old.done &&
        sameGrammarState(result.grammarState, old.states[done])
      ) {
        states = [...states, ...old.states.slice(done + 1)];
        done = old.done;
      }
      const memo: BlockMemo = {
        language: memoLanguage,
        theme,
        lines,
        tokens,
        states,
        done,
        dirty: null,
        paint,
      };
      send({
        type: "chunk",
        pos,
        text,
        language: languageAttr,
        from,
        to,
        decorations: built.decorations,
        memo,
      });
      // Another plugin may answer with a change of its own (a trailing
      // paragraph): the block is then painted from its stored colours on
      // the next run.
      if (view.state.doc !== doc) return false;
      if (codeColoursKey.getState(view.state)?.memos.get(pos) !== memo) {
        return true;
      }
      paintLines(
        view,
        paint,
        contentStart,
        lines,
        lineStarts,
        tokens,
        fromLine,
        toLine,
      );
      chunk = done;
    }
    return true;
  };

  const colourPending = async () => {
    timer = undefined;
    if (destroyed || running) return;
    running = true;
    const { doc } = view.state;
    try {
      for (;;) {
        const pending = codeColoursKey.getState(view.state)?.pending;
        const pos = pending?.[0];
        if (pos === undefined || destroyed || view.state.doc !== doc) break;
        if (!(await colourBlock(pos, doc))) break;
        send({ type: "done", pos });
      }
    } finally {
      running = false;
    }
    if (!destroyed && codeColoursKey.getState(view.state)?.pending.length) {
      schedule();
    }
  };

  if (codeColoursKey.getState(view.state)?.pending.length) schedule();

  return {
    update(view: EditorView, previous: EditorState) {
      const state = codeColoursKey.getState(view.state);
      const before = codeColoursKey.getState(previous);
      if (!state) return;
      const rewritten =
        view.state.doc !== previous.doc ||
        state.decorations !== before?.decorations;
      if (state.memos !== before?.memos) {
        const paints = new Set<BlockPaint>();
        for (const memo of state.memos.values()) paints.add(memo.paint);
        // A block deleted, or turned plain, takes its colours with it.
        for (const paint of livePaints) {
          if (!paints.has(paint)) clearPaint(paint);
        }
        livePaints = paints;
      }
      if (rewritten && livePaints.size) requestFrame(true);
      if (!state.pending.length) return;
      if (
        view.state.doc !== previous.doc ||
        state.pending !== before?.pending
      ) {
        schedule();
      }
    },
    destroy() {
      destroyed = true;
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
      view.dom.removeEventListener("compositionend", onCompositionEnd);
      visibility?.disconnect();
      for (const paint of livePaints) clearPaint(paint);
      livePaints.clear();
    },
  };
}
