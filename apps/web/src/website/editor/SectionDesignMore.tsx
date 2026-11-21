import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import {
  SITE_DELAYS,
  SITE_GRADIENTS,
  SITE_OVERLAYS,
  siteAnchorSchema,
  type SiteDeviceOverride,
  type SiteSection,
  type SiteSectionStyle,
} from "@veolms/contracts";
import { useId, useState } from "react";
import { ToggleSwitch } from "../../components/ToggleSwitch";
import { cn } from "../../lib/utils";
import type { EditorDevice } from "./EditorCanvas";
import { fieldLabelClasses, textInputClasses } from "./editorStyles";
import { Segmented } from "./FieldControls";
import { ColorChoice } from "../../marketing/MarketingControls";
import { BackgroundField } from "./BackgroundField";

/** Colours offered for what shows beyond a shaped edge. */
const EDGE_COLOURS = [
  "#FFFFFF",
  "#F8FAFC",
  "#0F172A",
  "#111827",
  "#FEF3C7",
  "#E0F2FE",
  "#6366F1",
  "#F97316",
] as const;

/** Colours offered for a section's words. */
const TEXT_COLOURS = [
  "#FFFFFF",
  "#F8FAFC",
  "#111827",
  "#334155",
  "#FDE68A",
  "#F97316",
  "#6366F1",
  "#0EA5E9",
] as const;
import type { PageEdit } from "./pageDocument";

/** Sections whose items sit in a grid a phone or tablet can re-count. */
const GRID_SECTIONS = new Set([
  "courses",
  "features",
  "gallery",
  "pricing",
  "stats",
  "testimonials",
  "columns",
]);

const STEP_CHOICES = [
  { value: "none", label: "None" },
  { value: "sm", label: "S" },
  { value: "md", label: "M" },
  { value: "lg", label: "L" },
  { value: "xl", label: "XL" },
];

/** The gradients as small swatches; the page draws them from the theme. */
const GRADIENT_SWATCH: Record<number, string> = {
  1: "linear-gradient(135deg,var(--accent),color-mix(in srgb,var(--accent) 55%,#0f172a))",
  2: "linear-gradient(180deg,color-mix(in srgb,var(--accent) 16%,var(--surface)),var(--surface))",
  3: "radial-gradient(circle at 20% 10%,color-mix(in srgb,var(--accent) 30%,var(--surface)),var(--surface) 70%)",
  4: "linear-gradient(135deg,#0f172a,color-mix(in srgb,var(--accent) 40%,#0f172a))",
  5: "linear-gradient(90deg,color-mix(in srgb,var(--accent) 14%,var(--surface)),var(--surface),color-mix(in srgb,var(--accent) 14%,var(--surface)))",
  6: "conic-gradient(from 210deg at 70% 30%,color-mix(in srgb,var(--accent) 34%,var(--surface)),var(--surface),color-mix(in srgb,var(--accent) 20%,var(--surface)),var(--surface),color-mix(in srgb,var(--accent) 34%,var(--surface)))",
};

function Field({
  label,
  badge,
  onReset,
  children,
}: {
  label: string;
  /** Shown when this value is the phone's or tablet's own. */
  badge?: string | null;
  onReset?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className={`${fieldLabelClasses} flex-1`}>{label}</span>
        {badge ? (
          <span className="mb-1.5 rounded-full bg-(--accent)/12 px-2 py-0.5 text-[11px] font-semibold text-(--accent)">
            {badge}
          </span>
        ) : null}
        {onReset ? (
          <button
            type="button"
            onClick={onReset}
            className="mb-1.5 cursor-pointer border-none bg-transparent p-0 text-[11.5px] font-semibold text-(--muted) underline hover:text-(--text)"
          >
            Reset
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/**
 * A section's further design: width, alignment, space, background, cards,
 * dividers, hover, timing, its link name, and what differs on a tablet or a
 * phone. Folded away until asked for, so the Design tab stays short.
 *
 * In phone or tablet view, the settings that may differ per device change
 * that device only, marked "Phone only" with a Reset; the rest change the
 * section everywhere.
 */
export function SectionDesignMore({
  section,
  device,
  onEdit,
}: {
  section: SiteSection;
  device: EditorDevice;
  onEdit: (edit: PageEdit) => void;
}) {
  const [open, setOpen] = useState(false);
  const anchorId = useId();
  const style: SiteSectionStyle = section.style ?? {};
  const onDevice = device === "desktop" ? null : device;
  const override: SiteDeviceOverride =
    (onDevice ? section.responsive?.[onDevice] : undefined) ?? {};
  const deviceName = device === "phone" ? "Phone" : "Tablet";
  const [anchor, setAnchor] = useState(style.anchor ?? "");
  const anchorOk = !anchor || siteAnchorSchema.safeParse(anchor).success;

  const setStyle = (patch: Partial<SiteSectionStyle>) =>
    onEdit({ type: "style", sectionId: section.id, patch });
  const setDevice = (patch: Partial<SiteDeviceOverride>) => {
    if (onDevice) {
      onEdit({
        type: "responsive",
        sectionId: section.id,
        device: onDevice,
        patch,
      });
    }
  };
  /** A setting that may differ per device: its value, and how to change it. */
  const perDevice = <Key extends "spacingTop" | "spacingBottom" | "align">(
    key: Key,
  ) => ({
    value: (onDevice ? (override[key] ?? style[key]) : style[key]) as
      SiteDeviceOverride[Key] | undefined,
    own: Boolean(onDevice && override[key] !== undefined),
    set: (value: SiteDeviceOverride[Key]) =>
      onDevice
        ? setDevice({ [key]: value } as Partial<SiteDeviceOverride>)
        : setStyle({ [key]: value } as Partial<SiteSectionStyle>),
    reset: () => setDevice({ [key]: undefined } as Partial<SiteDeviceOverride>),
  });
  const top = perDevice("spacingTop");
  const bottom = perDevice("spacingBottom");
  const align = perDevice("align");
  const background = style.background;

  return (
    <div className="grid gap-5">
      {/* Always in view: the change people look for first. */}
      <Field
        label="Background"
        onReset={
          background ? () => setStyle({ background: undefined }) : undefined
        }
      >
        <BackgroundField
          value={background}
          onChange={(next) => setStyle({ background: next })}
          onImageChange={(next) =>
            onEdit({
              type: "style",
              sectionId: section.id,
              patch: {
                background: (previous: unknown) => {
                  const current =
                    previous &&
                    typeof previous === "object" &&
                    (previous as { kind?: string }).kind === "image"
                      ? (previous as Extract<
                          SiteSectionStyle["background"],
                          { kind: "image" }
                        >)
                      : {
                          kind: "image" as const,
                          overlay: 40 as const,
                          image: { src: "", alt: "" },
                        };
                  return {
                    ...current,
                    image:
                      typeof next === "function" ? next(current.image) : next,
                  };
                },
              },
            })
          }
        />
      </Field>
      <Field
        label="Text colour"
        onReset={
          style.textColour
            ? () => setStyle({ textColour: undefined })
            : undefined
        }
      >
        <ColorChoice
          label="Words and headings"
          value={style.textColour?.toUpperCase() ?? null}
          options={TEXT_COLOURS}
          defaultLabel="Automatic"
          defaultColor="var(--text)"
          onChange={(colour) =>
            setStyle({ textColour: colour?.toLowerCase() ?? undefined })
          }
        />
      </Field>
      <div className="rounded-xl border border-[color-mix(in_srgb,var(--text)_9%,transparent)]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full cursor-pointer items-center gap-2 border-none bg-transparent px-3 py-2.5 text-left text-[13px] font-semibold text-(--text)"
        >
          <CaretDown
            size={13}
            aria-hidden="true"
            className={cn(
              "shrink-0 text-(--muted) transition-transform",
              !open && "-rotate-90",
            )}
          />
          More design
          {onDevice ? (
            <span className="ml-auto text-[11.5px] font-medium text-(--muted)">
              Changes marked {deviceName} only
            </span>
          ) : null}
        </button>
        {open ? (
          <div className="grid gap-5 border-t border-[color-mix(in_srgb,var(--text)_7%,transparent)] p-3">
            {onDevice ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] font-semibold text-(--text)">
                  Show on {deviceName.toLowerCase()}
                </span>
                <ToggleSwitch
                  checked={!override.hidden}
                  onChange={(checked) =>
                    setDevice({ hidden: checked ? undefined : true })
                  }
                  label={`Show this section on ${deviceName.toLowerCase()}`}
                />
              </div>
            ) : null}

            <Field
              label="Space above"
              badge={top.own ? `${deviceName} only` : null}
              onReset={top.own ? top.reset : undefined}
            >
              <Segmented
                label="Space above"
                value={top.value ?? ""}
                options={STEP_CHOICES}
                onChange={(value) =>
                  top.set(value as SiteDeviceOverride["spacingTop"])
                }
              />
            </Field>
            <Field
              label="Space below"
              badge={bottom.own ? `${deviceName} only` : null}
              onReset={bottom.own ? bottom.reset : undefined}
            >
              <Segmented
                label="Space below"
                value={bottom.value ?? ""}
                options={STEP_CHOICES}
                onChange={(value) =>
                  bottom.set(value as SiteDeviceOverride["spacingBottom"])
                }
              />
            </Field>
            <Field
              label="Words"
              badge={align.own ? `${deviceName} only` : null}
              onReset={align.own ? align.reset : undefined}
            >
              <Segmented
                label="Words"
                value={align.value ?? "start"}
                options={[
                  { value: "start", label: "Left" },
                  { value: "center", label: "Centred" },
                ]}
                onChange={(value) =>
                  align.set(value as SiteDeviceOverride["align"])
                }
              />
            </Field>

            {onDevice && GRID_SECTIONS.has(section.type) ? (
              <Field
                label={`Items in a row on ${deviceName.toLowerCase()}`}
                badge={override.columns ? `${deviceName} only` : null}
                onReset={
                  override.columns
                    ? () => setDevice({ columns: undefined })
                    : undefined
                }
              >
                <Segmented
                  label="Items in a row"
                  value={String(override.columns ?? "")}
                  options={[1, 2, 3, 4].map((count) => ({
                    value: String(count),
                    label: String(count),
                  }))}
                  onChange={(value) =>
                    setDevice({
                      columns: Number(value) as SiteDeviceOverride["columns"],
                    })
                  }
                />
              </Field>
            ) : null}
            {onDevice ? (
              <Field
                label={`Heading size on ${deviceName.toLowerCase()}`}
                badge={override.headingScale ? `${deviceName} only` : null}
                onReset={
                  override.headingScale
                    ? () => setDevice({ headingScale: undefined })
                    : undefined
                }
              >
                <Segmented
                  label="Heading size"
                  value={override.headingScale ?? "md"}
                  options={[
                    { value: "sm", label: "Smaller" },
                    { value: "md", label: "As set" },
                    { value: "lg", label: "Bigger" },
                  ]}
                  onChange={(value) =>
                    setDevice({
                      headingScale:
                        value === "md"
                          ? undefined
                          : (value as SiteDeviceOverride["headingScale"]),
                    })
                  }
                />
              </Field>
            ) : null}

            <Field label="Width">
              <Segmented
                label="Width"
                value={style.width ?? "normal"}
                options={[
                  { value: "narrow", label: "Narrow" },
                  { value: "normal", label: "Normal" },
                  { value: "wide", label: "Wide" },
                  { value: "full", label: "Full" },
                ]}
                onChange={(value) =>
                  setStyle({
                    width:
                      value === "normal"
                        ? undefined
                        : (value as SiteSectionStyle["width"]),
                  })
                }
              />
            </Field>

            <Field label="Cards">
              <Segmented
                label="Cards"
                value={style.card ?? "theme"}
                options={[
                  { value: "theme", label: "Theme" },
                  { value: "flat", label: "Flat" },
                  { value: "bordered", label: "Lined" },
                  { value: "elevated", label: "Raised" },
                  { value: "glass", label: "Glass" },
                ]}
                onChange={(value) =>
                  setStyle({
                    card:
                      value === "theme"
                        ? undefined
                        : (value as SiteSectionStyle["card"]),
                  })
                }
              />
            </Field>

            {(["dividerTop", "dividerBottom"] as const).map((key) => (
              <Field
                key={key}
                label={key === "dividerTop" ? "Top edge" : "Bottom edge"}
              >
                <Segmented
                  label={key === "dividerTop" ? "Top edge" : "Bottom edge"}
                  value={style[key] ?? "straight"}
                  options={[
                    { value: "straight", label: "Straight" },
                    { value: "wave", label: "Wave" },
                    { value: "tilt", label: "Tilt" },
                    { value: "curve", label: "Curve" },
                  ]}
                  onChange={(value) =>
                    setStyle({
                      [key]:
                        value === "straight"
                          ? undefined
                          : (value as SiteSectionStyle["dividerTop"]),
                    })
                  }
                />
                {style[key] ? (
                  <div className="mt-2.5">
                    <ColorChoice
                      label="Colour beyond the edge"
                      value={style[`${key}Colour`]?.toUpperCase() ?? null}
                      options={EDGE_COLOURS}
                      defaultLabel="Page background"
                      defaultColor="var(--canvas)"
                      onChange={(colour) =>
                        setStyle({
                          [`${key}Colour`]: colour?.toLowerCase() ?? undefined,
                        })
                      }
                    />
                  </div>
                ) : null}
              </Field>
            ))}

            <Field label="When a card is pointed at">
              <Segmented
                label="When a card is pointed at"
                value={style.hover ?? "theme"}
                options={[
                  { value: "theme", label: "Theme" },
                  { value: "none", label: "Still" },
                  { value: "lift", label: "Lift" },
                  { value: "zoom", label: "Zoom" },
                  { value: "glow", label: "Glow" },
                ]}
                onChange={(value) =>
                  setStyle({
                    hover:
                      value === "theme"
                        ? undefined
                        : (value as SiteSectionStyle["hover"]),
                  })
                }
              />
            </Field>

            <Field label="Wait before it comes into view">
              <Segmented
                label="Wait before it comes into view"
                value={String(style.animationDelay ?? 0)}
                options={SITE_DELAYS.map((value) => ({
                  value: String(value),
                  label: value === 0 ? "None" : `${value / 1000}s`,
                }))}
                onChange={(value) =>
                  setStyle({
                    animationDelay:
                      Number(value) === 0
                        ? undefined
                        : (Number(value) as SiteSectionStyle["animationDelay"]),
                  })
                }
              />
            </Field>

            <label className="block" htmlFor={anchorId}>
              <span className={fieldLabelClasses}>
                Link name, for buttons that jump here
              </span>
              <input
                id={anchorId}
                className={textInputClasses}
                value={anchor}
                maxLength={40}
                placeholder="pricing"
                aria-invalid={!anchorOk}
                onChange={(event) => {
                  const next = event.target.value.toLowerCase();
                  setAnchor(next);
                  if (!next) setStyle({ anchor: undefined });
                  else if (siteAnchorSchema.safeParse(next).success) {
                    setStyle({ anchor: next });
                  }
                }}
              />
              <span
                // Not cn(): it would read text-(--muted) as a size and drop text-[12px].
                className={`mt-1 block text-[12px] ${anchorOk ? "text-(--muted)" : "text-rose-500"}`}
              >
                {anchorOk
                  ? anchor
                    ? `Buttons can go to #${anchor}.`
                    : "Lowercase letters, numbers and hyphens."
                  : "Start with a letter; use lowercase letters, numbers and hyphens."}
              </span>
            </label>
          </div>
        ) : null}
      </div>
    </div>
  );
}
