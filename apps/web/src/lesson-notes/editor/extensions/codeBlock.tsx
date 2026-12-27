import CodeBlock from "@tiptap/extension-code-block";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import type { NoteInline } from "@veolms/contracts";
import {
  CODE_BLOCK_FILE_NAME_CLASS,
  CODE_BLOCK_FRAME_CLASS,
  CODE_BLOCK_GUTTER_CLASS,
  CODE_BLOCK_HEADER_CLASS,
  CODE_BLOCK_LABEL_CLASS,
} from "../../../components/code/HighlightedCodeBlock";
import { languageLabel } from "../../../components/code/detectLanguage";
import { cn } from "../../../lib/utils";
import { NOTE_CAPTION_CLASS, NoteInlineContent } from "../../blocks";

/**
 * Code in the reader's code card, coloured as the reader colours it
 * (`NoteCodeColours`). The language and wrapping are set in the layout
 * panel.
 */
function CodeBlockView({ node }: ReactNodeViewProps) {
  const language = (node.attrs.language as string | null) || "plain text";
  const caption = (node.attrs.caption as NoteInline[] | null) ?? [];
  const wrap = node.attrs.wrap === true;
  const fileName = (node.attrs.fileName as string | null) || "";
  // The text is one run, so a wrapped line would push its numbers out of
  // place: they show in the preview and for learners.
  const lineNumbers = node.attrs.lineNumbers === true && !wrap;
  return (
    <NodeViewWrapper as="figure" className="my-1 min-w-0">
      <div className={cn(CODE_BLOCK_FRAME_CLASS, "bg-(--le-code)")}>
        <div contentEditable={false} className={CODE_BLOCK_HEADER_CLASS}>
          <span className="flex min-w-0 items-center gap-2">
            {fileName ? (
              <span className={CODE_BLOCK_FILE_NAME_CLASS}>{fileName}</span>
            ) : null}
            <span className={CODE_BLOCK_LABEL_CLASS}>
              {languageLabel(language)}
            </span>
          </span>
        </div>
        <pre
          className={`max-w-full p-3 font-mono text-[13px] leading-6 ${
            lineNumbers ? "flex" : ""
          } ${
            wrap
              ? "[overflow-wrap:anywhere] whitespace-pre-wrap"
              : "overflow-x-auto [overflow-wrap:normal] whitespace-pre [scrollbar-width:thin]"
          }`}
        >
          {lineNumbers ? (
            <span
              contentEditable={false}
              aria-hidden="true"
              className={CODE_BLOCK_GUTTER_CLASS}
            >
              {node.textContent.split("\n").map((_, index) => (
                <span key={index} className="block min-h-6">
                  {index + 1}
                </span>
              ))}
            </span>
          ) : null}
          <NodeViewContent<"code">
            as="code"
            className={lineNumbers ? "min-w-0 flex-1" : undefined}
          />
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
