/**
 * The blocks of a lesson note, shared by the learner's reader and the
 * owner's editor so the two look the same. Presentational only: nothing
 * here fetches; pictures stored as media and heading actions come from
 * `NoteBlocksProvider`.
 */
export { NoteBlockList, NoteBlockView } from "./NoteBlockList";
export {
  NoteBlocksProvider,
  useNoteBlocksEnvironment,
  type NoteBlocksEnvironment,
  type NoteMediaImageProps,
} from "./NoteBlocksContext";
export {
  NoteCalloutBlock,
  NoteCalloutIconView,
  noteCalloutClass,
} from "./NoteCalloutBlock";
export { NoteCodeBlock, NoteMathBlock } from "./NoteCodeBlock";
export { NoteColumnsBlock } from "./NoteColumnsBlock";
export {
  NOTE_HEADING_CLASS,
  NOTE_HEADING_SPACE,
  NOTE_TOGGLE_SUMMARY_CLASS,
  NoteHeadingBlock,
  NoteToggleCaret,
} from "./NoteHeadingBlock";
export { NoteIdeaBlock } from "./NoteIdeaBlock";
export { NoteImageBlock } from "./NoteImageBlock";
export {
  NOTE_INLINE_CODE_CLASS,
  NOTE_LINK_CLASS,
  NoteInlineContent,
} from "./NoteInlineContent";
export { NoteBookmarkBlock, NoteEmbedBlock } from "./NoteLinkBlocks";
export { NOTE_LIST_CLASS, NoteListBlock } from "./NoteListBlock";
export {
  NOTE_TABLE_CELL_CLASS,
  NOTE_TABLE_HEADER_CELL_CLASS,
  NoteTableBlock,
} from "./NoteTableBlock";
export {
  NOTE_DIVIDER_CLASS,
  NOTE_PARAGRAPH_CLASS,
  NOTE_QUOTE_CLASS,
  NoteDividerBlock,
  NoteParagraphBlock,
  NoteQuoteBlock,
} from "./NoteTextBlocks";
export { NoteTimelineBlock } from "./NoteTimelineBlock";
export { NoteTocBlock } from "./NoteTocBlock";
export { NoteToggleBlock } from "./NoteToggleBlock";
export {
  NOTE_CAPTION_CLASS,
  NOTE_CARD_CLASS,
  NOTE_HAIRLINE_COLOR,
  NOTE_IDEAS_ROOT_CLASS,
  NOTE_ROOT_CLASS,
} from "./noteBlockStyles";
export {
  isNoteBackgroundColor,
  noteBlockColorClass,
  noteColorClass,
} from "./noteColors";
export { noteEmbedPlayerUrl } from "./noteEmbedSource";
export { svgDataUrl } from "./svgDataUrl";
export { TIMELINE_ICON } from "./timelineIcons";
