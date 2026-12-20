import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  NOTE_TIMELINE_MAX_EVENTS,
  NOTE_TIMELINE_MIN_EVENTS,
  NOTE_TIMELINE_WHEN_MAX,
  TIMELINE_ICONS,
  type NoteImageBlock,
  type NoteTimelinePicture,
  type TimelineIcon,
} from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { useState } from "react";
import { NoteImageBlock as NoteImageView } from "../../blocks";
import { TIMELINE_ICON } from "../../blocks/timelineIcons";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../components/ui/popover";
import { useChoosePicture } from "./ideaViews";

/*
 * What a timeline and its events show in the editor, around the line typed
 * in each event: the icon menu, the time box and the picture slot.
 */

const SMALL_BUTTON_CLASS =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-35";

function pictureBlock(picture: NoteTimelinePicture): NoteImageBlock {
  return {
    type: "image",
    ...("mediaId" in picture
      ? { mediaId: picture.mediaId }
      : { svg: picture.svg }),
    alt: picture.alt,
    caption: [],
    width: 1,
    align: "center",
  };
}

export function TimelineView({ node, editor, getPos }: ReactNodeViewProps) {
  const full = node.childCount >= NOTE_TIMELINE_MAX_EVENTS;
  const addEvent = () => {
    const pos = getPos();
    if (!editor.isEditable || pos === undefined || full) return;
    const event = editor.schema.nodes[N.timelineEvent]!.create({
      when: "",
      icon: "milestone",
      picture: null,
    });
    editor
      .chain()
      .insertContentAt(pos + node.nodeSize - 1, event.toJSON())
      .run();
  };
  return (
    <NodeViewWrapper className="my-2 rounded-xl border border-(--border) px-4 py-3">
      <NodeViewContent className="flex flex-col gap-3" />
      <div contentEditable={false} className="mt-3 flex">
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={addEvent}
          disabled={full || !editor.isEditable}
          className={SMALL_BUTTON_CLASS}
        >
          <Plus size={14} weight="bold" aria-hidden="true" />
          Add event
        </button>
      </div>
    </NodeViewWrapper>
  );
}

export function TimelineEventView({
  node,
  editor,
  getPos,
  updateAttributes,
}: ReactNodeViewProps) {
  const choosePicture = useChoosePicture();
  const [menuOpen, setMenuOpen] = useState(false);
  const attrs = node.attrs as {
    when: string;
    icon: TimelineIcon;
    picture: NoteTimelinePicture | null;
  };
  // Drawn from the value at render time; node views are not drawn again
  // when the editor turns read-only (a Notion paste), so the buttons ask
  // `editor.isEditable` again when pressed.
  const editable = editor.isEditable;
  const { Icon, label } = TIMELINE_ICON[attrs.icon] ?? TIMELINE_ICON.milestone;
  const empty = attrs.when.trim().length === 0;

  // Counted live: events added or removed elsewhere change this answer.
  const eventCount = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const pos = getPos();
      return pos === undefined
        ? 0
        : current.state.doc.resolve(pos).parent.childCount;
    },
  });
  const canRemove = eventCount > NOTE_TIMELINE_MIN_EVENTS;

  const pickIcon = (icon: TimelineIcon) => {
    setMenuOpen(false);
    if (editor.isEditable) updateAttributes({ icon });
  };
  const pick = () => {
    if (!editor.isEditable) return;
    choosePicture?.((picture) => {
      if (!editor.isDestroyed && editor.isEditable) {
        updateAttributes({ picture });
      }
    });
  };
  const remove = () => {
    const pos = getPos();
    if (!editor.isEditable || pos === undefined || !canRemove) return;
    editor
      .chain()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .run();
  };

  return (
    <NodeViewWrapper className="flex flex-wrap items-start gap-3">
      <div contentEditable={false} className="flex items-center gap-2">
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger
            type="button"
            aria-label={`Icon: ${label}`}
            title={`Icon: ${label}`}
            disabled={!editable}
            onMouseDown={(event) => event.preventDefault()}
            className="grid size-9 shrink-0 place-items-center rounded-full border border-(--border) text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Icon size={18} weight="bold" aria-hidden="true" />
          </PopoverTrigger>
          {menuOpen ? (
            <PopoverContent
              align="start"
              className="flex flex-col gap-0.5 p-1.5"
            >
              {TIMELINE_ICONS.map((kind) => {
                const { Icon: KindIcon, label: kindLabel } =
                  TIMELINE_ICON[kind];
                return (
                  <button
                    key={kind}
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pickIcon(kind)}
                    aria-pressed={kind === attrs.icon}
                    className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-(--hover) ${
                      kind === attrs.icon
                        ? "font-semibold text-(--text)"
                        : "text-(--text-secondary)"
                    }`}
                  >
                    <KindIcon size={16} weight="bold" aria-hidden="true" />
                    {kindLabel}
                  </button>
                );
              })}
            </PopoverContent>
          ) : null}
        </Popover>
        <input
          type="text"
          value={attrs.when}
          maxLength={NOTE_TIMELINE_WHEN_MAX}
          readOnly={!editable}
          placeholder="When, e.g. 2009"
          aria-label="When"
          aria-invalid={empty ? true : undefined}
          onChange={(event) => {
            if (editable) updateAttributes({ when: event.target.value });
          }}
          className={`h-9 w-36 rounded-md border bg-transparent px-2 text-sm font-semibold text-(--text) placeholder:font-normal placeholder:text-(--muted) focus-visible:outline-2 focus-visible:outline-(--accent) ${
            empty ? "border-red-500" : "border-(--border)"
          }`}
        />
      </div>
      <div contentEditable={false} className="flex items-center gap-2">
        {attrs.picture ? (
          <div className="w-20 shrink-0 overflow-hidden rounded-lg">
            <NoteImageView block={pictureBlock(attrs.picture)} />
          </div>
        ) : null}
        {choosePicture ? (
          <>
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={pick}
              disabled={!editable}
              className={SMALL_BUTTON_CLASS}
            >
              {attrs.picture ? "Change" : "Add picture"}
            </button>
            {attrs.picture ? (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() =>
                  editor.isEditable && updateAttributes({ picture: null })
                }
                disabled={!editable}
                className={SMALL_BUTTON_CLASS}
              >
                Remove
              </button>
            ) : null}
          </>
        ) : null}
      </div>
      <NodeViewContent className="min-h-7 min-w-48 flex-1 break-words" />
      <div contentEditable={false}>
        <button
          type="button"
          aria-label="Remove event"
          title="Remove event"
          onMouseDown={(event) => event.preventDefault()}
          onClick={remove}
          disabled={!canRemove || !editable}
          className={SMALL_BUTTON_CLASS}
        >
          <Trash size={14} aria-hidden="true" />
        </button>
      </div>
    </NodeViewWrapper>
  );
}
