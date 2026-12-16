import type { NoteTimelineBlock as NoteTimelineBlockData } from "@veolms/contracts";
import { useNoteBlocksEnvironment } from "./NoteBlocksContext";
import { NoteInlineContent } from "./NoteInlineContent";
import { svgDataUrl } from "./svgDataUrl";
import { TIMELINE_ICON } from "./timelineIcons";

const PICTURE_CLASS =
  "block aspect-square h-auto w-full rounded-xl object-cover";

/**
 * A story as events in order: an icon, an optional picture, then the time
 * and the line. The line joining the icons and each event's colour are in
 * `lesson-notes.css`.
 */
export function NoteTimelineBlock({ block }: { block: NoteTimelineBlockData }) {
  const { MediaImage } = useNoteBlocksEnvironment();
  const hasPictures = block.events.some((event) => event.picture);
  return (
    <ol
      className="lesson-note-timeline"
      data-pictures={hasPictures ? "" : undefined}
    >
      {block.events.map((event, index) => {
        const { Icon } = TIMELINE_ICON[event.icon];
        const picture = event.picture;
        return (
          <li key={index} className="lesson-note-event">
            <span aria-hidden="true" className="lesson-note-node">
              <Icon weight="bold" className="size-[1em]" />
            </span>
            {hasPictures ? (
              <div className="min-w-0">
                {picture && "svg" in picture ? (
                  <img
                    src={svgDataUrl(picture.svg)}
                    alt={picture.alt}
                    loading="lazy"
                    decoding="async"
                    className={PICTURE_CLASS}
                  />
                ) : picture && "mediaId" in picture ? (
                  <MediaImage
                    mediaId={picture.mediaId}
                    alt={picture.alt}
                    className={PICTURE_CLASS}
                  />
                ) : null}
              </div>
            ) : null}
            <div className="min-w-0">
              <h3 className="lesson-note-event-when">{event.when}</h3>
              <p className="break-words">
                <NoteInlineContent content={event.content} />
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
