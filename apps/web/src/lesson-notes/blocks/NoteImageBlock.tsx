import type { NoteImageBlock as NoteImageBlockData } from "@veolms/contracts";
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

/**
 * A picture at its stored width and alignment. SVG kept in the note is
 * shown through a `data:` address only (see `svgDataUrl`); uploaded
 * pictures come from whoever shows the note (`MediaImage`).
 */
export function NoteImageBlock({ block }: { block: NoteImageBlockData }) {
  const { MediaImage } = useNoteBlocksEnvironment();
  const imageClass = useNoteIdeasLook() ? IDEAS_IMAGE_CLASS : IMAGE_CLASS;
  return (
    <figure
      className={`my-1 flex min-w-0 flex-col ${ALIGN_CLASS[block.align]}`}
    >
      <div className="max-w-full" style={{ width: `${block.width * 100}%` }}>
        {block.svg ? (
          <img
            src={svgDataUrl(block.svg)}
            alt={block.alt}
            loading="lazy"
            decoding="async"
            className={imageClass}
          />
        ) : block.mediaId ? (
          <MediaImage
            mediaId={block.mediaId}
            alt={block.alt}
            className={imageClass}
          />
        ) : null}
      </div>
      {block.caption.length ? (
        <figcaption className={NOTE_CAPTION_CLASS}>
          <NoteInlineContent content={block.caption} />
        </figcaption>
      ) : null}
    </figure>
  );
}
