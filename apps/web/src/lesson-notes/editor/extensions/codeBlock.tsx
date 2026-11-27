import CodeBlock from "@tiptap/extension-code-block";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import type { NoteInline } from "@veolms/contracts";
import {
  CODE_BLOCK_FRAME_CLASS,
  CODE_BLOCK_HEADER_CLASS,
  CODE_BLOCK_LABEL_CLASS,
} from "../../../components/code/HighlightedCodeBlock";
import { NOTE_CAPTION_CLASS, NoteInlineContent } from "../../blocks";

/**
 * Code in the reader's code card. Colours come in the preview and for
 * learners; here the text stays plain while it is typed. The language and
 * wrapping are set in the layout panel.
 */
function CodeBlockView({ node }: ReactNodeViewProps) {
  const language = (node.attrs.language as string | null) || "plain text";
  const caption = (node.attrs.caption as NoteInline[] | null) ?? [];
  const wrap = node.attrs.wrap === true;
  return (
    <NodeViewWrapper as="figure" className="my-1 min-w-0">
      <div className={CODE_BLOCK_FRAME_CLASS}>
        <div contentEditable={false} className={CODE_BLOCK_HEADER_CLASS}>
          <span className={CODE_BLOCK_LABEL_CLASS}>{language}</span>
        </div>
        <pre
          className={`max-w-full p-3 font-mono text-[13px] leading-6 ${
            wrap
              ? "[overflow-wrap:anywhere] whitespace-pre-wrap"
              : "overflow-x-auto [overflow-wrap:normal] whitespace-pre [scrollbar-width:thin]"
          }`}
        >
          <NodeViewContent<"code"> as="code" />
        </pre>
      </div>
      {caption.length ? (
        <figcaption contentEditable={false} className={NOTE_CAPTION_CLASS}>
          <NoteInlineContent content={caption} />
        </figcaption>
      ) : null}
    </NodeViewWrapper>
  );
}

export const NoteCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
}).configure({ defaultLanguage: "plain text", enableTabIndentation: true });
