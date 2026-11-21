import {
  SITE_BLURS,
  SITE_GRADIENTS,
  SITE_GRADIENT_ANGLES,
  SITE_OVERLAYS,
  type SiteSectionStyle,
} from "@veolms/contracts";
import { ArrowUpIcon as ArrowUp } from "@phosphor-icons/react/ArrowUp";
import { cn } from "../../lib/utils";
import { ColorChoice } from "../../marketing/MarketingControls";
import { Segmented } from "./FieldControls";
import { ImageField } from "./ImageField";

type Background = NonNullable<SiteSectionStyle["background"]>;
type ImageBackground = Extract<Background, { kind: "image" }>;

/** Colours offered first; any other is one click away. */
const PALETTE = [
  "#0F172A",
  "#1E293B",
  "#FFFFFF",
  "#F8FAFC",
  "#FEF3C7",
  "#FCE7F3",
  "#E0F2FE",
  "#DCFCE7",
  "#F97316",
  "#EF4444",
  "#EC4899",
  "#8B5CF6",
  "#6366F1",
  "#0EA5E9",
  "#14B8A6",
  "#22C55E",
] as const;

/** Ready gradients from two colours, to start from and change. */
const BLENDS = [
  { name: "Sunset", from: "#f97316", to: "#db2777" },
  { name: "Ocean", from: "#0ea5e9", to: "#6366f1" },
  { name: "Mint", from: "#34d399", to: "#06b6d4" },
  { name: "Night", from: "#0f172a", to: "#4338ca" },
  { name: "Peach", from: "#fde68a", to: "#fca5a5" },
  { name: "Grape", from: "#7c3aed", to: "#ec4899" },
] as const;

/** Ready glows: a base colour with soft blurred colours over it. */
const GLOWS = [
  {
    name: "Aurora",
    base: "#0b1020",
    colours: ["#22d3ee", "#a855f7", "#22c55e"],
  },
  {
    name: "Candy",
    base: "#fff7fb",
    colours: ["#f9a8d4", "#c4b5fd", "#fde68a"],
  },
  {
    name: "Ember",
    base: "#1c0f0a",
    colours: ["#f97316", "#ef4444", "#facc15"],
  },
  { name: "Sky", base: "#f0f9ff", colours: ["#7dd3fc", "#a5b4fc", "#99f6e4"] },
] as const;

/** The theme's ready gradients as small swatches (the page draws them). */
const THEME_GRADIENT_SWATCH: Record<(typeof SITE_GRADIENTS)[number], string> = {
  1: "linear-gradient(135deg,var(--accent),color-mix(in srgb,var(--accent) 55%,#0f172a))",
  2: "linear-gradient(180deg,color-mix(in srgb,var(--accent) 16%,var(--surface)),var(--surface))",
  3: "radial-gradient(circle at 20% 10%,color-mix(in srgb,var(--accent) 30%,var(--surface)),var(--surface) 70%)",
  4: "linear-gradient(135deg,#0f172a,color-mix(in srgb,var(--accent) 40%,#0f172a))",
  5: "linear-gradient(90deg,color-mix(in srgb,var(--accent) 14%,var(--surface)),var(--surface),color-mix(in srgb,var(--accent) 14%,var(--surface)))",
  6: "conic-gradient(from 210deg at 70% 30%,color-mix(in srgb,var(--accent) 34%,var(--surface)),var(--surface),color-mix(in srgb,var(--accent) 20%,var(--surface)),var(--surface),color-mix(in srgb,var(--accent) 34%,var(--surface)))",
};

/** The kinds of background, each drawn as what it looks like. */
const KINDS = [
  { value: "theme", label: "Theme", swatch: "var(--surface)" },
  { value: "colour", label: "Colour", swatch: "#6366f1" },
  {
    value: "gradient",
    label: "Gradient",
    swatch: "linear-gradient(135deg,#0ea5e9,#6366f1)",
  },
  {
    value: "glow",
    label: "Glow",
    swatch:
      "radial-gradient(60% 70% at 25% 30%,#22d3eeaa,transparent 70%),radial-gradient(60% 70% at 80% 70%,#a855f7aa,transparent 70%),#0b1020",
  },
  {
    value: "image",
    label: "Picture",
    swatch: "linear-gradient(180deg,#93c5fd,#fde68a 60%,#86efac)",
  },
] as const;

const BLUR_LABELS: Record<(typeof SITE_BLURS)[number], string> = {
  0: "None",
  4: "Light",
  8: "Medium",
  16: "Strong",
};

const lower = (value: string | null, fallback: string) =>
  (value ?? fallback).toLowerCase();

function blendCss(from: string, to: string, angle = 135, radial = false) {
  return radial
    ? `radial-gradient(circle at 30% 20%,${from},${to} 75%)`
    : `linear-gradient(${angle}deg,${from},${to})`;
}

function glowCss(base: string, colours: readonly string[]) {
  const [a, b = a, c = b] = colours;
  return `radial-gradient(45% 55% at 20% 25%,${a}aa,transparent 70%),radial-gradient(45% 55% at 80% 20%,${b}aa,transparent 70%),radial-gradient(55% 55% at 55% 90%,${c}aa,transparent 70%),${base}`;
}

/**
 * A section's background: the theme's own, one colour, a gradient (the
 * theme's or two colours of your own), a soft glow, or a picture. Every
 * choice starts from ready swatches; any colour is one click away.
 */
export function BackgroundField({
  value,
  onChange,
  onImageChange,
}: {
  value: Background | undefined;
  onChange: (value: Background | undefined) => void;
  /** A picture change that may land later (an upload). */
  onImageChange: Parameters<typeof ImageField>[0]["onChange"];
}) {
  const kind =
    value?.kind === "gradient" || value?.kind === "blend"
      ? "gradient"
      : (value?.kind ?? "theme");
  const choose = (next: (typeof KINDS)[number]["value"]) => {
    if (next === kind) return;
    onChange(
      next === "colour"
        ? { kind: "colour", value: "#1e293b" }
        : next === "gradient"
          ? {
              kind: "blend",
              from: BLENDS[1].from,
              to: BLENDS[1].to,
              angle: 135,
              shape: "linear",
            }
          : next === "glow"
            ? {
                kind: "glow",
                base: GLOWS[0].base,
                colours: [...GLOWS[0].colours],
                strength: "soft",
              }
            : next === "image"
              ? { kind: "image", overlay: 40, image: { src: "", alt: "" } }
              : undefined,
    );
  };
  return (
    <div className="grid gap-3">
      <div
        role="radiogroup"
        aria-label="Background"
        className="grid grid-cols-5 gap-1.5"
      >
        {KINDS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={kind === option.value}
            onClick={() => choose(option.value)}
            className={cn(
              "grid min-w-0 cursor-pointer gap-1 rounded-lg border bg-transparent p-1 transition-colors",
              kind === option.value
                ? "border-(--accent) text-(--text)"
                : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-(--muted) hover:text-(--text)",
            )}
          >
            <span
              aria-hidden="true"
              className="block aspect-[4/3] w-full rounded-md border border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
              style={{ background: option.swatch }}
            />
            {/* The size sits here, apart from cn(): it reads the colour
                class text-(--text) as a size and would drop it. */}
            <span className="block truncate text-center text-[11px] leading-tight font-semibold">
              {option.label}
            </span>
          </button>
        ))}
      </div>

      {value?.kind === "colour" ? (
        <ColorChoice
          label="Colour"
          value={value.value.toUpperCase()}
          options={PALETTE}
          onChange={(colour) =>
            onChange({ kind: "colour", value: lower(colour, value.value) })
          }
        />
      ) : null}

      {value?.kind === "gradient" || value?.kind === "blend" ? (
        <GradientChoice value={value} onChange={onChange} />
      ) : null}

      {value?.kind === "glow" ? (
        <GlowChoice value={value} onChange={onChange} />
      ) : null}

      {value?.kind === "image" ? (
        <PictureChoice
          value={value}
          onChange={onChange}
          onImageChange={onImageChange}
        />
      ) : null}

      {value && value.kind !== "image" ? (
        <p className="m-0 text-[11.5px] text-(--muted)">
          Words turn light or dark by themselves to stay readable.
        </p>
      ) : null}
    </div>
  );
}

function Swatch({
  label,
  selected,
  background,
  onClick,
}: {
  label: string;
  selected: boolean;
  background: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "aspect-[4/3] w-full cursor-pointer rounded-lg border border-[color-mix(in_srgb,var(--text)_14%,transparent)] transition-transform hover:scale-[1.04]",
        selected && "outline-2 outline-offset-2 outline-(--accent)",
      )}
      style={{ background }}
    />
  );
}

function GradientChoice({
  value,
  onChange,
}: {
  value: Extract<Background, { kind: "gradient" | "blend" }>;
  onChange: (value: Background) => void;
}) {
  const own = value.kind === "blend" ? value : null;
  const setOwn = (patch: Partial<Extract<Background, { kind: "blend" }>>) =>
    onChange({
      kind: "blend",
      from: own?.from ?? BLENDS[1].from,
      to: own?.to ?? BLENDS[1].to,
      angle: own?.angle ?? 135,
      shape: own?.shape ?? "linear",
      ...patch,
    });
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <span className="text-[12px] font-medium text-(--muted)">
          Ready-made
        </span>
        <div
          role="radiogroup"
          aria-label="Ready gradients"
          className="grid grid-cols-6 gap-2"
        >
          {BLENDS.map((blend) => (
            <Swatch
              key={blend.name}
              label={blend.name}
              selected={own?.from === blend.from && own.to === blend.to}
              background={blendCss(blend.from, blend.to)}
              onClick={() => setOwn({ from: blend.from, to: blend.to })}
            />
          ))}
          {SITE_GRADIENTS.map((preset) => (
            <Swatch
              key={preset}
              label={`Theme gradient ${preset}`}
              selected={value.kind === "gradient" && value.preset === preset}
              background={THEME_GRADIENT_SWATCH[preset]}
              onClick={() => onChange({ kind: "gradient", preset })}
            />
          ))}
        </div>
        <span className="text-[11.5px] text-(--muted)">
          The second row follows your theme’s colours.
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <ColorChoice
          label="From"
          value={(own?.from ?? BLENDS[1].from).toUpperCase()}
          options={[]}
          onChange={(colour) => setOwn({ from: lower(colour, "#0ea5e9") })}
        />
        <ColorChoice
          label="To"
          value={(own?.to ?? BLENDS[1].to).toUpperCase()}
          options={[]}
          onChange={(colour) => setOwn({ to: lower(colour, "#6366f1") })}
        />
      </div>
      <div className="grid gap-1.5">
        <span className="text-[12px] font-medium text-(--muted)">Style</span>
        <Segmented
          label="Gradient style"
          value={own?.shape ?? "linear"}
          options={[
            { value: "linear", label: "Straight" },
            { value: "radial", label: "Round" },
          ]}
          onChange={(shape) => setOwn({ shape: shape as "linear" | "radial" })}
        />
      </div>
      {own?.shape !== "radial" ? (
        <div className="grid gap-1.5">
          <span className="text-[12px] font-medium text-(--muted)">
            Direction
          </span>
          <div
            role="radiogroup"
            aria-label="Direction"
            className="grid grid-cols-8 gap-1"
          >
            {SITE_GRADIENT_ANGLES.map((angle) => (
              <button
                key={angle}
                type="button"
                role="radio"
                aria-checked={(own?.angle ?? 135) === angle && own !== null}
                aria-label={`${angle} degrees`}
                title={`${angle}°`}
                onClick={() => setOwn({ angle })}
                className={cn(
                  "grid aspect-square cursor-pointer place-items-center rounded-lg border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent text-(--muted) hover:text-(--text)",
                  own?.angle === angle &&
                    "border-(--accent) bg-(--accent)/12 text-(--accent)",
                )}
              >
                <ArrowUp size={14} style={{ rotate: `${angle}deg` }} />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function GlowChoice({
  value,
  onChange,
}: {
  value: Extract<Background, { kind: "glow" }>;
  onChange: (value: Background) => void;
}) {
  const set = (patch: Partial<Extract<Background, { kind: "glow" }>>) =>
    onChange({ ...value, ...patch });
  return (
    <div className="grid gap-3">
      <div
        role="radiogroup"
        aria-label="Ready glows"
        className="grid grid-cols-4 gap-2"
      >
        {GLOWS.map((glow) => (
          <Swatch
            key={glow.name}
            label={glow.name}
            selected={
              value.base === glow.base &&
              value.colours.join() === glow.colours.join()
            }
            background={glowCss(glow.base, glow.colours)}
            onClick={() => set({ base: glow.base, colours: [...glow.colours] })}
          />
        ))}
      </div>
      <ColorChoice
        label="Base colour"
        value={value.base.toUpperCase()}
        options={PALETTE.slice(0, 8)}
        onChange={(colour) => set({ base: lower(colour, value.base) })}
      />
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map((index) => (
          <ColorChoice
            key={index}
            label={`Glow ${index + 1}`}
            value={(
              value.colours[index] ?? value.colours.at(-1)!
            ).toUpperCase()}
            options={[]}
            onChange={(colour) => {
              const colours = [0, 1, 2].map(
                (at) => value.colours[at] ?? value.colours.at(-1)!,
              );
              colours[index] = lower(colour, colours[index]!);
              set({ colours });
            }}
          />
        ))}
      </div>
      <div className="grid gap-1.5">
        <span className="text-[12px] font-medium text-(--muted)">Strength</span>
        <Segmented
          label="Glow strength"
          value={value.strength}
          options={[
            { value: "soft", label: "Soft" },
            { value: "strong", label: "Strong" },
          ]}
          onChange={(strength) =>
            set({ strength: strength as "soft" | "strong" })
          }
        />
      </div>
    </div>
  );
}

function PictureChoice({
  value,
  onChange,
  onImageChange,
}: {
  value: ImageBackground;
  onChange: (value: Background) => void;
  onImageChange: Parameters<typeof ImageField>[0]["onChange"];
}) {
  return (
    <div className="grid gap-3">
      <ImageField
        label="Picture"
        value={value.image}
        onChange={onImageChange}
      />
      <div className="grid gap-1.5">
        <span className="text-[12px] font-medium text-(--muted)">
          Darken the picture
        </span>
        <Segmented
          label="Darken the picture"
          value={String(value.overlay)}
          options={SITE_OVERLAYS.map((overlay) => ({
            value: String(overlay),
            label: `${overlay}%`,
          }))}
          onChange={(overlay) =>
            onChange({
              ...value,
              overlay: Number(overlay) as ImageBackground["overlay"],
            })
          }
        />
      </div>
      <div className="grid gap-1.5">
        <span className="text-[12px] font-medium text-(--muted)">Blur</span>
        <Segmented
          label="Blur the picture"
          value={String(value.blur ?? 0)}
          options={SITE_BLURS.map((blur) => ({
            value: String(blur),
            label: BLUR_LABELS[blur],
          }))}
          onChange={(blur) => {
            const amount = Number(blur) as NonNullable<ImageBackground["blur"]>;
            const { blur: _old, ...rest } = value;
            onChange(amount ? { ...rest, blur: amount } : rest);
          }}
        />
      </div>
    </div>
  );
}
