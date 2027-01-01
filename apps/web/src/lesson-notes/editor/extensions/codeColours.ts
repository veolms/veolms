import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { codeColoursKey, codeColoursState } from "./codeColoursState";
import { colouringView } from "./codeColoursView";
import { codeHighlightsSupported } from "./codeHighlights";

/**
 * Code in the notes editor in the reader's colours. Colours are live DOM
 * ranges in CSS highlights (`codeHighlights.ts`), which follow the text as
 * it is typed; only italic and bold are decorations. While a key is handled
 * the plugin only moves those and notes which code blocks the change
 * touched (`codeColoursState.ts`). Once typing has paused for `delayMs`,
 * those blocks are coloured a few lines at a time, each step its own small
 * task, from the first changed line until the colours after it are known
 * to be the same as before (`codeColoursView.ts`). Any change of the text
 * stops the colouring until the next pause. A step is put in only if the
 * block's text and language are still what was coloured, and never as an
 * undo step.
 */

export { codeColoursKey };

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
    if (!codeHighlightsSupported()) return [];
    const { delayMs } = this.options;
    return [
      new Plugin({
        key: codeColoursKey,
        state: codeColoursState,
        props: {
          decorations: (state) => codeColoursKey.getState(state)?.decorations,
        },
        view: (view) => colouringView(view, delayMs),
      }),
    ];
  },
});
