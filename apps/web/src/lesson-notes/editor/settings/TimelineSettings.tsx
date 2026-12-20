import { ArrowDownIcon as ArrowDown } from "@phosphor-icons/react/ArrowDown";
import { ArrowUpIcon as ArrowUp } from "@phosphor-icons/react/ArrowUp";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { Node as PmNode } from "@tiptap/pm/model";
import {
  NOTE_TIMELINE_MAX_EVENTS,
  NOTE_TIMELINE_MIN_EVENTS,
  NOTE_TIMELINE_WHEN_MAX,
  TIMELINE_ICONS,
  type NoteTimelinePicture,
  type TimelineIcon,
} from "@veolms/contracts";
import { TIMELINE_ICON } from "../../blocks/timelineIcons";
import { useChoosePicture } from "../extensions/ideaViews";
import {
  addTimelineEvent,
  eventPositions,
  followBlock,
  moveTimelineEvent,
  PICTURE_NOT_PLACED,
  removeTimelineEvent,
  setEventAttrs,
  setEventAttrsAt,
} from "./commands";
import { NOTE_HAIRLINE_COLOR } from "../../blocks";
import { Field, FIELD_CLASS, SMALL_BUTTON_CLASS } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  useSettingsNotice,
  type BlockSettingsProps,
} from "./SettingsGroup";

const ICON_BUTTON_CLASS =
  "grid size-8 shrink-0 place-items-center rounded-lg text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-35";

/** One event's date or label, icon and picture, and its place in the story. */
function EventSettings({
  event,
  index,
  count,
  onChange,
  onPickPicture,
  onMove,
  onRemove,
}: {
  event: PmNode;
  index: number;
  count: number;
  onChange: (attrs: Record<string, unknown>) => void;
  onPickPicture: () => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const choosePicture = useChoosePicture();
  const attrs = event.attrs as {
    when: string;
    icon: TimelineIcon;
    picture: NoteTimelinePicture | null;
  };
  const words = event.textContent.trim();
  const name = attrs.when.trim() || `Event ${index + 1}`;
  return (
    <li
      aria-label={name}
      className={`flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0 ${NOTE_HAIRLINE_COLOR}`}
    >
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-(--text)">
          {name}
        </span>
        <button
          type="button"
          aria-label={`Move ${name} earlier`}
          title="Move earlier"
          disabled={index === 0}
          onClick={() => onMove(-1)}
          className={ICON_BUTTON_CLASS}
        >
          <ArrowUp size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={`Move ${name} later`}
          title="Move later"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
          className={ICON_BUTTON_CLASS}
        >
          <ArrowDown size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={`Remove ${name}`}
          title="Remove event"
          disabled={count <= NOTE_TIMELINE_MIN_EVENTS}
          onClick={onRemove}
          className={ICON_BUTTON_CLASS}
        >
          <Trash size={14} aria-hidden="true" />
        </button>
      </div>
      {words ? (
        <p className="truncate text-xs text-(--muted)">{words}</p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Date or label">
          <input
            value={attrs.when}
            maxLength={NOTE_TIMELINE_WHEN_MAX}
            placeholder="2009"
            aria-invalid={attrs.when.trim() ? undefined : true}
            onChange={(change) => onChange({ when: change.target.value })}
            className={FIELD_CLASS}
          />
        </Field>
        <Field label="Icon">
          <select
            value={attrs.icon}
            onChange={(change) => onChange({ icon: change.target.value })}
            className={FIELD_CLASS}
          >
            {TIMELINE_ICONS.map((kind) => (
              <option key={kind} value={kind}>
                {TIMELINE_ICON[kind].label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {choosePicture ? (
          <button
            type="button"
            onClick={onPickPicture}
            className={SMALL_BUTTON_CLASS}
          >
            {attrs.picture ? "Replace picture" : "Add picture"}
          </button>
        ) : null}
        {attrs.picture ? (
          <button
            type="button"
            onClick={() => onChange({ picture: null })}
            className={SMALL_BUTTON_CLASS}
          >
            Remove picture
          </button>
        ) : null}
      </div>
      {attrs.picture ? (
        <Field label="Picture description">
          <input
            value={attrs.picture.alt}
            maxLength={500}
            onChange={(change) =>
              onChange({
                picture: { ...attrs.picture, alt: change.target.value },
              })
            }
            className={FIELD_CLASS}
          />
        </Field>
      ) : null}
    </li>
  );
}

/** A timeline's events: add, remove and reorder them, and set each one. */
export function TimelineSettings({ editor, target }: BlockSettingsProps) {
  const timeline = target.node;
  const events: PmNode[] = [];
  timeline.forEach((event) => events.push(event));
  const count = events.length;
  const choosePicture = useChoosePicture();
  const say = useSettingsNotice();
  // The upload takes a while: the event is followed through what the
  // author changes meanwhile (typing, moving events), so the picture lands
  // on the same event, or the author is told it was not placed.
  const pickPicture = (index: number) => {
    const at = eventPositions(timeline, target.pos)[index];
    if (!choosePicture || at === undefined) return;
    const event = followBlock(editor, at);
    choosePicture(
      (picture) => {
        const now = event.at();
        if (editor.isDestroyed || !editor.isEditable) return;
        if (now === null) say(PICTURE_NOT_PLACED);
        else setEventAttrsAt(editor, now, { picture });
      },
      // Picked, cancelled or failed: the event is no longer followed.
      event.stop,
    );
  };
  return (
    <SettingsGroup title="Timeline">
      <SettingsHint>
        {count} events, {NOTE_TIMELINE_MIN_EVENTS} to {NOTE_TIMELINE_MAX_EVENTS}
        . Each event&apos;s line is typed in the note.
      </SettingsHint>
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {events.map((event, index) => (
          <EventSettings
            key={index}
            event={event}
            index={index}
            count={count}
            onChange={(attrs) =>
              setEventAttrs(editor, target.pos, index, attrs)
            }
            onPickPicture={() => pickPicture(index)}
            onMove={(by) => moveTimelineEvent(editor, target.pos, index, by)}
            onRemove={() => removeTimelineEvent(editor, target.pos, index)}
          />
        ))}
      </ol>
      <button
        type="button"
        disabled={count >= NOTE_TIMELINE_MAX_EVENTS}
        onClick={() => addTimelineEvent(editor, target.pos)}
        className={`${SMALL_BUTTON_CLASS} self-start`}
      >
        Add event
      </button>
    </SettingsGroup>
  );
}
