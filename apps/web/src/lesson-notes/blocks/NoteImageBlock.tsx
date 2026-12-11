import type { NoteImageBlock as NoteImageBlockData } from "@veolms/contracts";
import { inlineText } from "@veolms/lesson-notes";
import {
  useNoteBlocksEnvironment,
  useNoteIdeasLook,
} from "./NoteBlocksContext";
import { NoteInlineContent } from "./NoteInlineContent";
import { NOTE_CAPTION_CLASS } from "./noteBlockStyles";
import { svgDataUrl } from "./svgDataUrl";

const ALIGN_CLASS = {
  left: "items-start",
  center: "items-center",
  right: "items-end",
} as const;

const IMAGE_CLASS = "block h-auto w-full rounded-md";
/** The ideas look rounds a picture like the code and comparison boxes. */
const IDEAS_IMAGE_CLASS = "block h-auto w-full rounded-xl";
/** The picture as a button that opens it full screen (`openPicture`). */
const OPEN_BUTTON_CLASS =
  "block w-full cursor-zoom-in border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

/**
 * A picture at its stored width and alignment. SVG kept in the note is
 * shown through a `data:` address only (see `svgDataUrl`); uploaded
 * pictures come from whoever shows the note (`MediaImage`). In the reader
 * the picture is a button that opens it full screen. Its name is its alt
 * text, or its caption when it has none.
 */
export function NoteImageBlock({ block }: { block: NoteImageBlockData }) {
  const { MediaImage, openPicture } = useNoteBlocksEnvironment();
  const ideasLook = useNoteIdeasLook();
  const imageClass = ideasLook ? IDEAS_IMAGE_CLASS : IMAGE_CLASS;
  const name = block.alt.trim() || inlineText(block.caption).trim();
  const picture = block.svg ? (
    <img
      src={svgDataUrl(block.svg)}
      alt={name}
      loading="lazy"
      decoding="async"
      className={imageClass}
    />
  ) : block.mediaId ? (
    <MediaImage mediaId={block.mediaId} alt={name} className={imageClass} />
  ) : null;
  return (
    <figure
      className={`my-1 flex min-w-0 flex-col ${ALIGN_CLASS[block.align]}`}
    >
      <div className="max-w-full" style={{ width: `${block.width * 100}%` }}>
        {picture && openPicture ? (
          <button
            type="button"
            data-note-picture=""
            aria-haspopup="dialog"
            // A picture with neither alt text nor caption still says what
            // the button does.
            aria-label={name ? undefined : "Open picture"}
            className={`${OPEN_BUTTON_CLASS} ${ideasLook ? "rounded-xl" : "rounded-md"}`}
            onClick={(event) => openPicture(event.currentTarget)}
          >
            {picture}
          </button>
        ) : (
          picture
        )}
      </div>
      {block.caption.length ? (
        <figcaption className={NOTE_CAPTION_CLASS}>
          <NoteInlineContent content={block.caption} />
        </figcaption>
      ) : null}
    </figure>
  );
}
