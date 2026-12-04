import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { AttrStep, type Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  currentCodeTheme,
  highlighterFor,
  highlightLines,
  resolveShikiLanguage,
  sameGrammarState,
  watchCodeTheme,
  type CodeGrammarState,
  type CodeTheme,
  type HighlightedToken,
} from "../../../components/code/shikiTokens";
import {
  alignLines,
  clearPaint,
  codeHighlightsSupported,
  newPaint,
  paintIsStale,
  paintLines,
  realign,
  realignPaint,
  setPaintWindow,
  type BlockPaint,
} from "./codeHighlights";

/**
 * Code in the notes editor in the reader's colours. Colours are live DOM
 * ranges in CSS highlights (`codeHighlights.ts`), which follow the text as
 * it is typed; only italic and bold are decorations. While a key is handled
 * the plugin only moves those and notes which code blocks the change
 * touched. Once typing has paused for `delayMs`, those blocks are coloured
 * `CHUNK_LINES` lines at a time, each step its own small task, from the
 * first changed line until the colours after it are known to be the same
 * as before. Any change of the text stops the colouring until the next
 * pause. A step is put in only if the block's text and language are still
 * what was coloured, and never as an undo step.
 */

const CODE_BLOCK = "codeBlock";
/** Lines coloured in one step: about 10ms of Shiki for JavaScript. */
const CHUNK_LINES = 50;
/** Lines painted above and below the screen, so a short scroll is ready. */
const MARGIN_LINES = 20;

/** What a block was last coloured from, kept to colour only what changed. */
interface BlockMemo {
  language: string;
  theme: CodeTheme;
  /** The block's lines when it was coloured. */
  lines: readonly string[];
  /** Each line's colours; none for a line not coloured yet. */
  tokens: readonly (readonly HighlightedToken[] | undefined)[];
  /** The grammar before each step; the first is the start. */
  states: readonly (CodeGrammarState | undefined)[];
  /** Steps whose colours are in, for those lines. */
  done: number;
  /** Where the text has been changed since, in the document. */
  dirty: { from: number; to: number } | null;
  /** The block's ranges on the page; the same object as the memo moves. */
  paint: BlockPaint;
}

interface CodeColoursState {
  decorations: DecorationSet;
  /** Code blocks waiting to be coloured, by position. */
  pending: readonly number[];
  memos: ReadonlyMap<number, BlockMemo>;
}

type CodeColoursMeta =
  | { type: "touch"; positions: number[] }
  | { type: "done"; pos: number }
  | {
      type: "chunk";
      pos: number;
      text: string;
      language: unknown;
      from: number;
      to: number;
      decorations: Decoration[];
      memo: BlockMemo;
    };

export const codeColoursKey = new PluginKey<CodeColoursState>("codeColours");

function codeBlockPositions(doc: PmNode) {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === CODE_BLOCK) {
      positions.push(pos);
      return false;
    }
    return true;
  });
  return positions;
}

/** Follows positions through a change; a deleted one is dropped. */
function mapPositions(positions: readonly number[], mapping: Mapping) {
  const mapped: number[] = [];
  for (const pos of positions) {
    const result = mapping.mapResult(pos, 1);
    if (!result.deleted) mapped.push(result.pos);
  }
  return mapped;
}

/** The code blocks a change wrote into, with where, in the changed doc. */
function touchedCodeBlocks(tr: Transaction) {
  const { doc, mapping } = tr;
  const touched = new Map<number, { from: number; to: number }>();
  const note = (from: number, to: number) => {
    const start = Math.max(0, Math.min(from, to));
    const end = Math.min(doc.content.size, Math.max(from, to));
    doc.nodesBetween(start, end, (node, pos) => {
      if (node.type.name !== CODE_BLOCK) return true;
      const seen = touched.get(pos);
      touched.set(pos, {
        from: Math.min(seen?.from ?? start, start),
        to: Math.max(seen?.to ?? end, end),
      });
      return false;
    });
  };
  mapping.maps.forEach((map, index) => {
    const rest = mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      note(rest.map(newStart, -1), rest.map(newEnd, 1));
    });
    // A language set on its own moves nothing, so it has no range.
    const step = tr.steps[index];
    if (step instanceof AttrStep) {
      const pos = rest.map(step.pos, 1);
      note(pos, pos + 1);
    }
  });
  return touched;
}

function mapMemos(
  memos: ReadonlyMap<number, BlockMemo>,
  tr: Transaction,
  touched: Map<number, { from: number; to: number }>,
) {
  const mapped = new Map<number, BlockMemo>();
  for (const [pos, memo] of memos) {
    const result = tr.mapping.mapResult(pos, 1);
    if (result.deleted) continue;
    const dirty = memo.dirty && {
      from: tr.mapping.map(memo.dirty.from, -1),
      to: tr.mapping.map(memo.dirty.to, 1),
    };
    const change = touched.get(result.pos);
    mapped.set(result.pos, {
      ...memo,
      dirty: change
        ? {
            from: Math.min(dirty?.from ?? change.from, change.from),
            to: Math.max(dirty?.to ?? change.to, change.to),
          }
        : dirty,
    });
  }
  return mapped;
}

function tokenDecorations(tokens: HighlightedToken[][], start: number) {
  const decorations: Decoration[] = [];
  let offset = 0;
  tokens.forEach((line, lineIndex) => {
    if (lineIndex > 0) offset += 1;
    for (const token of line) {
      const end = offset + token.content.length;
      // Highlights cannot set the font, so italic and bold (rare: regex
      // escapes, markdown) stay decorations.
      const style =
        token.fontStyle === 1
          ? "font-style:italic"
          : token.fontStyle === 2
            ? "font-weight:700"
            : "";
      if (style && token.content.trim()) {
        decorations.push(
          Decoration.inline(start + offset, start + end, { style }, { style }),
        );
      }
      offset = end;
    }
  });
  return { decorations, length: offset };
}

/** The inline style a font decoration was made with (kept in its spec). */
function styleOf(decoration: Decoration) {
  return (decoration.spec as { style?: string }).style;
}

function applyChunk(
  state: CodeColoursState,
  doc: PmNode,
  meta: Extract<CodeColoursMeta, { type: "chunk" }>,
): CodeColoursState {
  const node = doc.nodeAt(meta.pos);
  if (
    node?.type.name !== CODE_BLOCK ||
    node.textContent !== meta.text ||
    node.attrs.language !== meta.language
  ) {
    return state;
  }
  const found = state.decorations.find(meta.from, meta.to);
  // The same italic and bold as before (a theme switch, an unchanged
  // step): keep the set, so ProseMirror does not redraw the block.
  const same =
    found.length === meta.decorations.length &&
    found.every((old, index) => {
      const next = meta.decorations[index];
      return (
        next !== undefined &&
        old.from === next.from &&
        old.to === next.to &&
        styleOf(old) === styleOf(next)
      );
    });
  const decorations = same
    ? state.decorations
    : state.decorations.remove(found).add(doc, meta.decorations);
  const memos = new Map(state.memos);
  memos.set(meta.pos, meta.memo);
  return { ...state, decorations, memos };
}

function clearBlock(
  state: CodeColoursState,
  doc: PmNode,
  pos: number,
): CodeColoursState {
  const node = doc.nodeAt(pos);
  if (node?.type.name !== CODE_BLOCK) return state;
  const memos = new Map(state.memos);
  memos.delete(pos);
  const found = state.decorations.find(pos + 1, pos + node.nodeSize - 1);
  return {
    ...state,
    decorations: found.length
      ? state.decorations.remove(found)
      : state.decorations,
    memos,
  };
}

/** Lets the browser handle keys and paint before the next step. */
function nextTask() {
  const scheduler = (
    globalThis as { scheduler?: { yield?: () => Promise<void> } }
  ).scheduler;
  return scheduler?.yield
    ? scheduler.yield()
    : new Promise<void>((resolve) => window.setTimeout(resolve, 0));
}

/** The line holding a text offset, given where each line starts. */
function lineAt(lineStarts: readonly number[], offset: number) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((lineStarts[middle] ?? 0) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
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

function codeColoursPlugin(delayMs: number) {
  return new Plugin<CodeColoursState>({
    key: codeColoursKey,
    state: {
      // Every code block once, when the editor opens.
      init: (_config, { doc }) => ({
        decorations: DecorationSet.empty,
        pending: codeBlockPositions(doc),
        memos: new Map(),
      }),
      apply(tr, value) {
        let state = value;
        if (tr.docChanged) {
          const touched = touchedCodeBlocks(tr);
          const pending = new Set(mapPositions(state.pending, tr.mapping));
          for (const pos of touched.keys()) pending.add(pos);
          state = {
            decorations: state.decorations.map(tr.mapping, tr.doc),
            pending: [...pending],
            memos: mapMemos(state.memos, tr, touched),
          };
        }
        const meta = tr.getMeta(codeColoursKey) as CodeColoursMeta | undefined;
        if (!meta) return state;
        if (meta.type === "touch") {
          return {
            ...state,
            pending: [...new Set([...state.pending, ...meta.positions])],
          };
        }
        if (meta.type === "chunk") return applyChunk(state, tr.doc, meta);
        return {
          ...clearBlockIfPlain(state, tr.doc, meta.pos),
          pending: state.pending.filter((pos) => pos !== meta.pos),
        };
      },
    },
    props: {
      decorations: (state) => codeColoursKey.getState(state)?.decorations,
    },
    view: (view) => colouringView(view, delayMs),
  });
}

/** A finished block keeps its colours; one with no known language loses them. */
function clearBlockIfPlain(
  state: CodeColoursState,
  doc: PmNode,
  pos: number,
): CodeColoursState {
  const node = doc.nodeAt(pos);
  if (node?.type.name !== CODE_BLOCK) return state;
  const language = node.attrs.language as unknown;
  return resolveShikiLanguage(
    typeof language === "string" ? language : undefined,
  )
    ? state
    : clearBlock(state, doc, pos);
}

/** Where each line starts in the text. */
function lineStartsOf(lines: readonly string[]) {
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return starts;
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

function colouringView(view: EditorView, delayMs: number) {
  let destroyed = false;
  let running = false;
  let timer: number | undefined;
  let livePaints = new Set<BlockPaint>();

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

  /**
   * Paints a block again from its stored colours, after ProseMirror
   * rewrote its text. Lines changed since stay plain until the pause.
   */
  const repaint = (pos: number, memo: BlockMemo) => {
    const node = view.state.doc.nodeAt(pos);
    if (node?.type.name !== CODE_BLOCK) return;
    const lines = node.textContent.split("\n");
    const lineStarts = lineStartsOf(lines);
    const tokens = realign(memo.tokens, memo.lines, lines);
    clearPaint(memo.paint);
    const { from, to } = visibleWindow(view, pos, lineStarts);
    memo.paint.from = from;
    memo.paint.to = to;
    paintLines(view, memo.paint, pos + 1, lines, lineStarts, tokens, from, to);
  };

  /** After a scroll: each block paints the lines that came on screen. */
  const followScroll = () => {
    const state = codeColoursKey.getState(view.state);
    if (!state || destroyed) return;
    for (const [pos, memo] of state.memos) {
      const node = view.state.doc.nodeAt(pos);
      if (node?.type.name !== CODE_BLOCK) continue;
      const lines = node.textContent.split("\n");
      const lineStarts = lineStartsOf(lines);
      const { from, to } = visibleWindow(view, pos, lineStarts);
      if (from === memo.paint.from && to === memo.paint.to) continue;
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
    }
  };
  let frame = 0;
  const onScroll = () => {
    frame ||= window.requestAnimationFrame(() => {
      frame = 0;
      followScroll();
    });
  };
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onScroll, { passive: true });

  /**
   * Colours one block step by step. False: stopped, because the text, the
   * language or the theme changed or the editor closed; the block stays
   * waiting.
   */
  const colourBlock = async (pos: number, doc: PmNode) => {
    const node = doc.nodeAt(pos);
    if (node?.type.name !== CODE_BLOCK) return true;
    const languageAttr = node.attrs.language as unknown;
    const language = resolveShikiLanguage(
      typeof languageAttr === "string" ? languageAttr : undefined,
    );
    // "done" then drops its memo, and with it its colours.
    if (!language) return true;
    const theme = currentCodeTheme();
    const text = node.textContent;
    const lines = text.split("\n");
    const lineStarts = lineStartsOf(lines);
    const contentStart = pos + 1;
    const chunkCount = Math.ceil(lines.length / CHUNK_LINES);

    const stored = codeColoursKey.getState(view.state)?.memos.get(pos);
    const paint = stored?.paint ?? newPaint();
    // Lines typed into since lose their stretched colours now.
    realignPaint(paint, lines);
    const old =
      stored?.language === language && stored.theme === theme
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
      if (destroyed || view.state.doc !== doc || theme !== currentCodeTheme()) {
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
          lines.slice(fromLine, toLine).join("\n"),
          language,
          theme,
          states[chunk],
        );
      } catch {
        return true;
      }
      const built = tokenDecorations(result.tokens, from);
      // Runs that do not add up to the lines would colour the wrong letters.
      if (
        built.length !== to - from ||
        result.tokens.length !== toLine - fromLine
      ) {
        return true;
      }
      tokens = [...tokens];
      result.tokens.forEach((line, index) => {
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
        language,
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

  const stopWatching = watchCodeTheme(() =>
    send({ type: "touch", positions: codeBlockPositions(view.state.doc) }),
  );
  if (codeColoursKey.getState(view.state)?.pending.length) schedule();

  return {
    update(view: EditorView, previous: EditorState) {
      const state = codeColoursKey.getState(view.state);
      const before = codeColoursKey.getState(previous);
      if (!state) return;
      const rewritten =
        view.state.doc !== previous.doc ||
        state.decorations !== before?.decorations;
      if (state.memos !== before?.memos || rewritten) {
        const paints = new Set<BlockPaint>();
        for (const [pos, memo] of state.memos) {
          paints.add(memo.paint);
          if (rewritten && paintIsStale(memo.paint)) repaint(pos, memo);
        }
        // A block deleted, or turned plain, takes its colours with it.
        for (const paint of livePaints)
          if (!paints.has(paint)) clearPaint(paint);
        livePaints = paints;
      }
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
      stopWatching();
      for (const paint of livePaints) clearPaint(paint);
      livePaints.clear();
    },
  };
}

export interface NoteCodeColoursOptions {
  /** How long typing must pause before code is coloured again. */
  delayMs: number;
}

/**
 * Colours the notes editor's code blocks as the reader does. Without the
 * CSS Custom Highlight API the code stays plain and nothing runs.
 */
export const NoteCodeColours = Extension.create<NoteCodeColoursOptions>({
  name: "noteCodeColours",
  addOptions() {
    return { delayMs: 200 };
  },
  addProseMirrorPlugins() {
    return codeHighlightsSupported()
      ? [codeColoursPlugin(this.options.delayMs)]
      : [];
  },
});
