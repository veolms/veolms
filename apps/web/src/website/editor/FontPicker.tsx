import { useEffect } from "react";
import type { SiteFontId } from "@veolms/contracts";
import { SITE_FONTS, fontFaceCss } from "@veolms/site-render";
import { cn } from "../../lib/utils";
import { siteFontUrl } from "../websiteHelpers";
import { fieldLabelClasses } from "./editorStyles";

/** Pairs that work well together, to pick in one click. */
const PAIRS: ReadonlyArray<{
  label: string;
  heading: SiteFontId;
  body: SiteFontId;
}> = [
  { label: "Classic", heading: "playfair-display", body: "inter" },
  { label: "Friendly", heading: "poppins", body: "poppins" },
  { label: "Editorial", heading: "fraunces", body: "dm-sans" },
  { label: "Modern", heading: "space-grotesk", body: "inter" },
  { label: "Clean", heading: "plus-jakarta-sans", body: "plus-jakarta-sans" },
  { label: "Warm", heading: "lora", body: "nunito" },
];

const FACE_STYLE_ID = "site-font-faces";

/** The fonts' faces in the editor itself, so each name shows in its font. */
function useFontFaces() {
  useEffect(() => {
    if (document.getElementById(FACE_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = FACE_STYLE_ID;
    style.textContent = fontFaceCss(SITE_FONTS, siteFontUrl);
    document.head.append(style);
  }, []);
}

const stackOf = (id: SiteFontId | undefined) =>
  SITE_FONTS.find((font) => font.id === id)?.stack;

/**
 * The site's fonts: a ready pair, or a heading font and a body font of
 * your own. Each choice is shown in its own font. Left on "Theme", the
 * theme's fonts stay.
 */
export function FontPicker({
  heading,
  body,
  onChange,
}: {
  heading: SiteFontId | undefined;
  body: SiteFontId | undefined;
  onChange: (fonts: {
    headingFont?: SiteFontId;
    bodyFont?: SiteFontId;
  }) => void;
}) {
  useFontFaces();
  return (
    <div className="grid gap-3">
      <div>
        <span className={fieldLabelClasses}>Font pairs</span>
        <div
          role="radiogroup"
          aria-label="Font pairs"
          className="grid grid-cols-3 gap-1.5"
        >
          {PAIRS.map((pair) => {
            const on = heading === pair.heading && body === pair.body;
            return (
              <button
                key={pair.label}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() =>
                  onChange({ headingFont: pair.heading, bodyFont: pair.body })
                }
                className={cn(
                  "grid min-w-0 cursor-pointer gap-0.5 rounded-lg border bg-transparent px-2 py-2 text-left",
                  on
                    ? "border-(--accent) bg-(--accent)/8"
                    : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)]",
                )}
              >
                <span
                  className="block truncate text-[16px] leading-tight font-bold text-(--text)"
                  style={{ fontFamily: stackOf(pair.heading) }}
                >
                  Aa
                </span>
                <span
                  className="block truncate text-[11px] text-(--muted)"
                  style={{ fontFamily: stackOf(pair.body) }}
                >
                  {pair.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <FontList
        label="Headings"
        value={heading}
        onChange={(headingFont) => onChange({ headingFont, bodyFont: body })}
      />
      <FontList
        label="Body text"
        value={body}
        onChange={(bodyFont) => onChange({ headingFont: heading, bodyFont })}
      />
    </div>
  );
}

function FontList({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SiteFontId | undefined;
  onChange: (value: SiteFontId | undefined) => void;
}) {
  const options = [
    { id: undefined, label: "Theme", stack: undefined },
    ...SITE_FONTS.map((font) => ({
      id: font.id,
      label: font.label,
      stack: font.stack,
    })),
  ];
  return (
    <div>
      <span className={fieldLabelClasses}>{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5"
      >
        {options.map((option) => {
          const on = value === option.id;
          return (
            <button
              key={option.id ?? "theme"}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(option.id)}
              className={cn(
                "min-w-0 cursor-pointer rounded-lg border bg-transparent px-2.5 py-2 text-left",
                on
                  ? "border-(--accent) bg-(--accent)/8"
                  : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)]",
              )}
            >
              <span
                className="block truncate text-[14px] text-(--text)"
                style={{ fontFamily: option.stack }}
              >
                {option.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
