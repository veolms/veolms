import type { CSSProperties } from "react";
import type { Icon } from "@phosphor-icons/react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FileTextIcon } from "@phosphor-icons/react/FileText";
import { HeadphonesIcon } from "@phosphor-icons/react/Headphones";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { VideoCameraIcon } from "@phosphor-icons/react/VideoCamera";
import audio44 from "../../assets/content-type-icons/audio-44.webp";
import audio88 from "../../assets/content-type-icons/audio-88.webp";
import audio132 from "../../assets/content-type-icons/audio-132.webp";
import document44 from "../../assets/content-type-icons/document-44.webp";
import document88 from "../../assets/content-type-icons/document-88.webp";
import document132 from "../../assets/content-type-icons/document-132.webp";
import image44 from "../../assets/content-type-icons/image-44.webp";
import image88 from "../../assets/content-type-icons/image-88.webp";
import image132 from "../../assets/content-type-icons/image-132.webp";
import video44 from "../../assets/content-type-icons/video-44.webp";
import video88 from "../../assets/content-type-icons/video-88.webp";
import video132 from "../../assets/content-type-icons/video-132.webp";
import { handleRovingRadioKeyDown } from "../../accessibility/rovingTabFocus";
import { IconTile } from "../../components/lesson-editor/IconTile";
import type { TileColour } from "../../components/lesson-editor/partIdentity";

export type StudioLessonContentType = "video" | "audio" | "image" | "document";

export interface LessonContentTypeSelectorProps {
  value: StudioLessonContentType;
  onChange: (type: StudioLessonContentType) => void;
  disabled?: boolean;
  /** The types that already hold content (marked with a dot). */
  filledTypes?: ReadonlySet<StudioLessonContentType>;
  /**
   * "cards": the curriculum's large cards with their title and line.
   * "compact": four tiles in two rows, each with its own solid tile and
   * "Added" or "Empty" under its name, for a panel that names it (Content
   * settings on the Edit lesson page). The same radios and names either
   * way.
   */
  variant?: "cards" | "compact";
}

interface ContentTypeItem {
  id: StudioLessonContentType;
  label: string;
  src: string;
  srcSet: string;
  accentColor: string;
  glowColor: string;
}

const ICON_DISPLAY_SIZES = "(min-width: 640px) 44px, 40px";

function contentTypeIcon(src44: string, src88: string, src132: string) {
  return {
    src: src88,
    srcSet: `${src44} 44w, ${src88} 88w, ${src132} 132w`,
  };
}

const CONTENT_TYPES: readonly ContentTypeItem[] = [
  {
    id: "video",
    label: "Video",
    ...contentTypeIcon(video44, video88, video132),
    accentColor: "#1879f4",
    glowColor: "rgba(24, 121, 244, 0.38)",
  },
  {
    id: "audio",
    label: "Audio",
    ...contentTypeIcon(audio44, audio88, audio132),
    accentColor: "#ee3a84",
    glowColor: "rgba(238, 58, 132, 0.38)",
  },
  {
    id: "image",
    label: "Image",
    ...contentTypeIcon(image44, image88, image132),
    accentColor: "#1bcead",
    glowColor: "rgba(27, 206, 173, 0.38)",
  },
  {
    id: "document",
    label: "Doc",
    ...contentTypeIcon(document44, document88, document132),
    accentColor: "#f8c72a",
    glowColor: "rgba(248, 199, 42, 0.4)",
  },
] as const;

/** Each type's glyph on its tile (the compact tiles). */
const COMPACT_GLYPHS: Record<StudioLessonContentType, Icon> = {
  video: VideoCameraIcon,
  audio: HeadphonesIcon,
  image: ImageIcon,
  document: FileTextIcon,
};

/** Each type's tile colour (the compact tiles). */
const TILE_COLOURS: Record<StudioLessonContentType, TileColour> = {
  video: "sky",
  audio: "violet",
  image: "teal",
  document: "amber",
};

export function LessonContentTypeSelector({
  value,
  onChange,
  disabled = false,
  filledTypes,
  variant = "cards",
}: LessonContentTypeSelectorProps) {
  if (variant === "compact") {
    return (
      <div
        role="radiogroup"
        aria-label="Content type"
        className="grid grid-cols-2 gap-2"
      >
        {CONTENT_TYPES.map((type) => {
          const isSelected = value === type.id;
          const isFilled = filledTypes?.has(type.id) ?? false;
          return (
            <button
              key={type.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={`${type.label}${isFilled ? ", has content" : ""}`}
              // One stop for Tab; the arrow keys move between the tiles.
              tabIndex={isSelected ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(type.id)}
              onKeyDown={handleRovingRadioKeyDown}
              className={`grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl border border-solid px-3 py-2.75 text-left transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-50 ${
                isSelected
                  ? "border-(--accent) bg-(--selected)"
                  : "border-(--le-field-line) bg-(--le-field-panel) hover:border-(--le-field-line-hover)"
              }`}
            >
              <IconTile
                colour={TILE_COLOURS[type.id]}
                icon={COMPACT_GLYPHS[type.id]}
                size="md"
              />
              <span className="grid min-w-0">
                <span className="truncate text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--text)">
                  {type.label}
                </span>
                <span className="inline-flex items-center gap-1.25 text-[calc(0.71875rem*var(--le-scale,1))] text-(--le-text-4)">
                  {isFilled ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-1.75 shrink-0 rounded-full bg-(--status-live)"
                      />
                      Added
                    </>
                  ) : (
                    "Empty"
                  )}
                </span>
              </span>
              {isSelected ? (
                <Check
                  size={15}
                  weight="bold"
                  aria-hidden="true"
                  className="text-(--accent-ink,var(--accent))"
                />
              ) : null}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-1">
        <label
          id="content-type-label"
          className="m-0 text-[calc(0.85rem*var(--le-scale,1))] sm:text-[calc(0.88rem*var(--le-scale,1))] font-bold text-(--text)"
        >
          Content Type <span className="text-red-500">*</span>
        </label>
      </div>
      <p className="m-0 text-[calc(0.74rem*var(--le-scale,1))] sm:text-[calc(0.76rem*var(--le-scale,1))] text-(--muted)">
        Add content to as many types as you like. Students see the one selected.
      </p>

      {/* 4 Cards Grid */}
      <div
        role="radiogroup"
        aria-labelledby="content-type-label"
        className="grid grid-cols-4 gap-2 sm:gap-2.5"
      >
        {CONTENT_TYPES.map((type) => {
          const isSelected = value === type.id;
          const isFilled = filledTypes?.has(type.id) ?? false;

          return (
            <button
              key={type.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={`${type.label}${isFilled ? ", has content" : ""}`}
              disabled={disabled}
              onClick={() => onChange(type.id)}
              style={
                {
                  "--type-accent": type.accentColor,
                  ...(isSelected
                    ? {
                        boxShadow: `0 0 16px ${type.glowColor}, var(--card-shadow)`,
                      }
                    : {}),
                } as CSSProperties
              }
              className={`group relative flex flex-col items-center justify-center gap-2 rounded-[14px] border-2 p-3 text-center transition-[border-color,background-color,box-shadow] duration-150 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                isSelected
                  ? "border-(--type-accent) bg-[color-mix(in_srgb,var(--type-accent)_14%,var(--surface))]"
                  : "border-transparent bg-(--card-surface,var(--surface)) shadow-(--card-shadow) hover:border-[color-mix(in_srgb,var(--type-accent)_55%,transparent)] hover:bg-[color-mix(in_srgb,var(--type-accent)_8%,var(--surface))]"
              }`}
            >
              <img
                src={type.src}
                srcSet={type.srcSet}
                sizes={ICON_DISPLAY_SIZES}
                width={44}
                height={44}
                alt=""
                aria-hidden="true"
                decoding="async"
                className="block h-10 w-10 sm:h-11 sm:w-11 object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.28)]"
              />

              <span
                className={`text-[calc(0.76rem*var(--le-scale,1))] sm:text-[calc(0.80rem*var(--le-scale,1))] font-bold ${
                  isSelected ? "text-(--text)" : "text-(--text-secondary)"
                }`}
              >
                {type.label}
              </span>
              {isFilled ? (
                <span
                  aria-hidden="true"
                  title="Has content"
                  className="absolute right-2 top-2 size-2 rounded-full bg-(--type-accent) shadow-[0_0_0_2px_var(--card-surface,var(--surface))]"
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
