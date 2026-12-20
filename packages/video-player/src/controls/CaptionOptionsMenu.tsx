import { useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import {
  CAPTION_COLORS,
  CAPTION_EDGE_STYLES,
  CAPTION_FONT_FAMILIES,
  CAPTION_FONT_OPACITIES,
  CAPTION_FONT_SIZES,
  CAPTION_OPACITIES,
  CAPTION_OPTION_META,
  formatCaptionOptionValue,
  resetCaptionPreferences,
  setCaptionStyle,
  useCaptionStyle,
  type CaptionOptionKey,
  type CaptionStyle,
} from "../captions/captionPreferences";
import { usePlayerTheme } from "../themes/PlayerThemeContext";
import { PlayerMenuItem } from "./menus";

export interface CaptionOptionsMenuProps {
  onBack: () => void;
  mobileInteraction?: boolean;
}

interface OptionChoice {
  id: string;
  label: string;
  selected: boolean;
  onSelect: () => void;
}

function getOptionChoices(
  style: CaptionStyle,
  key: CaptionOptionKey,
): OptionChoice[] {
  switch (key) {
    case "fontFamily":
      return CAPTION_FONT_FAMILIES.map((item) => ({
        id: item.id,
        label: item.label,
        selected: style.fontFamily === item.id,
        onSelect: () => setCaptionStyle({ fontFamily: item.id }),
      }));
    case "fontColor":
      return CAPTION_COLORS.map((item) => ({
        id: item.id,
        label: item.label,
        selected: style.fontColor === item.id,
        onSelect: () => setCaptionStyle({ fontColor: item.id }),
      }));
    case "backgroundColor":
      return CAPTION_COLORS.map((item) => ({
        id: item.id,
        label: item.label,
        selected: style.backgroundColor === item.id,
        onSelect: () => setCaptionStyle({ backgroundColor: item.id }),
      }));
    case "windowColor":
      return CAPTION_COLORS.map((item) => ({
        id: item.id,
        label: item.label,
        selected: style.windowColor === item.id,
        onSelect: () => setCaptionStyle({ windowColor: item.id }),
      }));
    case "fontSize":
      return CAPTION_FONT_SIZES.map((size) => ({
        id: String(size),
        label: `${size}%`,
        selected: style.fontSize === size,
        onSelect: () => setCaptionStyle({ fontSize: size }),
      }));
    case "backgroundOpacity":
      return CAPTION_OPACITIES.map((opacity) => ({
        id: String(opacity),
        label: `${opacity}%`,
        selected: style.backgroundOpacity === opacity,
        onSelect: () => setCaptionStyle({ backgroundOpacity: opacity }),
      }));
    case "windowOpacity":
      return CAPTION_OPACITIES.map((opacity) => ({
        id: String(opacity),
        label: `${opacity}%`,
        selected: style.windowOpacity === opacity,
        onSelect: () => setCaptionStyle({ windowOpacity: opacity }),
      }));
    case "fontOpacity":
      return CAPTION_FONT_OPACITIES.map((opacity) => ({
        id: String(opacity),
        label: `${opacity}%`,
        selected: style.fontOpacity === opacity,
        onSelect: () => setCaptionStyle({ fontOpacity: opacity }),
      }));
    case "edgeStyle":
      return CAPTION_EDGE_STYLES.map((item) => ({
        id: item.id,
        label: item.label,
        selected: style.edgeStyle === item.id,
        onSelect: () => setCaptionStyle({ edgeStyle: item.id }),
      }));
  }
}

/**
 * YouTube-exact Subtitles/CC -> Options view:
 * Font family, Font color, Font size, Background color, Background opacity,
 * Window color, Window opacity, Character edge style, Font opacity, and Reset.
 */
export function CaptionOptionsMenu({
  onBack,
  mobileInteraction = false,
}: CaptionOptionsMenuProps) {
  const { back: BackIcon, disclosure: DisclosureIcon } = usePlayerTheme().icons;
  const style = useCaptionStyle();
  const [activeKey, setActiveKey] = useState<CaptionOptionKey | null>(null);

  const headerClass = `-mx-2 mb-1 flex min-h-10 w-[calc(100%+1rem)] items-center gap-2 rounded-none border-b border-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_10%,transparent)] px-5 pb-2 text-left text-sm font-semibold text-(--video-player-menu-text) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--video-player-menu-text) sm:-mx-1.5 sm:w-[calc(100%+0.75rem)] sm:px-4.5 ${
    mobileInteraction ? "!-mx-2 !w-[calc(100%+1rem)] !px-5" : ""
  }`;

  if (activeKey) {
    const meta = CAPTION_OPTION_META.find((item) => item.key === activeKey);
    const choices = getOptionChoices(style, activeKey);
    return (
      <div
        data-video-player-caption-option-picker={activeKey}
        className="max-h-80 overflow-y-auto"
      >
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          data-menu-keep-open=""
          className={headerClass}
          onClick={() => setActiveKey(null)}
        >
          <BackIcon size={18} />
          {meta?.label ?? "Options"}
        </button>
        {choices.map((choice) => (
          <PlayerMenuItem
            key={choice.id}
            data-menu-keep-open=""
            label={choice.label}
            selected={choice.selected}
            trailing={
              choice.selected ? <Check size={14} weight="bold" /> : undefined
            }
            onClick={() => {
              choice.onSelect();
              setActiveKey(null);
            }}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      data-video-player-caption-options=""
      className="max-h-80 min-w-68 overflow-y-auto"
    >
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        data-menu-keep-open=""
        className={headerClass}
        onClick={onBack}
      >
        <BackIcon size={18} />
        Options
      </button>
      {CAPTION_OPTION_META.map((item) => (
        <PlayerMenuItem
          key={item.key}
          data-menu-keep-open=""
          label={item.label}
          description={formatCaptionOptionValue(style, item.key)}
          trailing={<DisclosureIcon size={17} />}
          onClick={() => setActiveKey(item.key)}
        />
      ))}
      <div className="my-1 border-t border-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_10%,transparent)]" />
      <PlayerMenuItem
        data-menu-keep-open=""
        label="Reset"
        onClick={() => resetCaptionPreferences()}
      />
    </div>
  );
}
