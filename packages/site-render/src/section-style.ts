import type {
  SiteDeviceOverride,
  SiteSectionResponsive,
  SiteSectionStyle,
} from "@veolms/contracts";
import type { SiteRenderContext } from "./context.ts";
import { html, type Html } from "./html.ts";
import { imageSrcSet } from "./images.ts";

/**
 * A section's own design (width, alignment, spacing, background, cards,
 * dividers, hover, per-device changes) as classes on its `<section>`, with
 * the CSS behind them. Every class comes from a fixed list; the only value
 * written into the page is a background colour already checked as
 * #rrggbb and an image address checked like any other.
 */

const STEP_PAD: Record<string, string> = {
  none: "0px",
  sm: "clamp(28px,5vw,40px)",
  md: "clamp(48px,8vw,80px)",
  lg: "clamp(68px,11vw,120px)",
  xl: "clamp(96px,15vw,168px)",
};

/** Lists whose columns a tablet or phone setting can change. */
const GRIDS =
  ".vp-course-list,.vp-feat-list,.vp-gallery-list,.vp-plans,.vp-stat-list,.vp-quotes,.vp-cols";

const DIVIDER_SVG: Record<string, string> = {
  wave: "M0 30 C 240 60 480 0 720 30 C 960 60 1200 0 1440 30 L1440 60 L0 60 Z",
  tilt: "M0 60 L1440 0 L1440 60 Z",
  curve: "M0 60 Q 720 -20 1440 60 Z",
};

function maskFor(path: string, flip: boolean): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1440 60' preserveAspectRatio='none'><path d='${path}' fill='black'${flip ? " transform='matrix(1 0 0 -1 0 60)'" : ""}/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * Shaped edges. A strip at the top or bottom of the section is painted in
 * the edge colour (the page background unless the creator picks one) and
 * cut to the shape, so the section's own background shows above or below
 * the wave and the chosen colour beyond it.
 */
function dividerCss(): string[] {
  const h = "clamp(24px,4vw,56px)";
  const rules: string[] = [];
  for (const [kind, path] of Object.entries(DIVIDER_SVG)) {
    for (const [edge, flip] of [
      ["t", false],
      ["b", true],
    ] as const) {
      // The section's part of the strip, taken out of a full strip: what is
      // left is the part beyond the edge.
      const mask = `linear-gradient(#000 0 0),${maskFor(path, flip)}`;
      rules.push(
        `.vp-d${edge}-${kind}>.vp-edge-${edge}{position:absolute;left:0;right:0;${edge === "t" ? "top" : "bottom"}:-1px;height:${h};z-index:1;pointer-events:none;background:var(--edge-${edge},var(--bg));-webkit-mask-image:${mask};-webkit-mask-size:100% 100%;-webkit-mask-repeat:no-repeat;-webkit-mask-composite:xor;mask-image:${mask};mask-size:100% 100%;mask-repeat:no-repeat;mask-composite:exclude}`,
      );
    }
  }
  return rules;
}

function deviceCss(prefix: "t" | "p"): string[] {
  const rules: string[] = [`.vp-${prefix}-hide{display:none}`];
  for (const [step, pad] of Object.entries(STEP_PAD)) {
    rules.push(`.vp-${prefix}-pt-${step}{padding-top:${pad}}`);
    rules.push(`.vp-${prefix}-pb-${step}{padding-bottom:${pad}}`);
  }
  rules.push(
    `.vp-${prefix}-al-center .vp-wrap{text-align:center}.vp-${prefix}-al-center .vp-head{margin-inline:auto}`,
    `.vp-${prefix}-al-start .vp-wrap{text-align:start}.vp-${prefix}-al-start .vp-head{margin-inline:0}`,
  );
  for (const count of [1, 2, 3, 4]) {
    rules.push(
      `.vp-${prefix}-cols-${count} :is(${GRIDS}){grid-template-columns:repeat(${count},minmax(0,1fr))!important}`,
    );
  }
  rules.push(
    `.vp-${prefix}-hs-sm{--hs:.85}`,
    `.vp-${prefix}-hs-md{--hs:1}`,
    `.vp-${prefix}-hs-lg{--hs:1.15}`,
  );
  const media =
    prefix === "t"
      ? "@media (min-width:720px) and (max-width:1023px)"
      : "@media (max-width:719px)";
  return rules.flatMap((rule) =>
    rule.split(/(?<=\})(?=\.)/u).map((one) => `${media}{${one}}`),
  );
}

/** The CSS behind every class `sectionLook` can give, a rule at a time. */
const SECTION_STYLE_RULES: readonly string[] = [
  ".vp-w-narrow{--width:760px}.vp-w-wide{--width:1320px}.vp-w-full .vp-wrap{max-width:none}",
  ".vp-al-center .vp-wrap{text-align:center}.vp-al-center .vp-head{margin-inline:auto}.vp-al-center .vp-actions{justify-content:center}",
  ...Object.entries(STEP_PAD).flatMap(([step, pad]) => [
    `.vp-pt-${step}{padding-top:${pad}}`,
    `.vp-pb-${step}{padding-bottom:${pad}}`,
  ]),
  // Gradients drawn from the theme's colours, so they follow every theme.
  ".vp-bg-g1{background:linear-gradient(135deg,var(--accent),color-mix(in srgb,var(--accent) 55%,var(--inverse-bg)));--s-text:var(--on-accent);--s-muted:color-mix(in srgb,var(--on-accent) 82%,transparent);--s-card:color-mix(in srgb,var(--on-accent) 10%,transparent);--s-border:color-mix(in srgb,var(--on-accent) 24%,transparent);--s-accent:var(--on-accent)}",
  ".vp-bg-g2{background:linear-gradient(180deg,var(--soft),var(--bg))}",
  ".vp-bg-g3{background:radial-gradient(circle at 20% 10%,color-mix(in srgb,var(--accent) 22%,var(--bg)),var(--bg) 60%)}",
  ".vp-bg-g4{background:linear-gradient(135deg,var(--inverse-bg),color-mix(in srgb,var(--accent) 35%,var(--inverse-bg)));--s-text:var(--inverse-text);--s-muted:var(--inverse-muted);--s-card:color-mix(in srgb,var(--inverse-text) 8%,transparent);--s-border:color-mix(in srgb,var(--inverse-text) 20%,transparent);--s-accent:var(--accent)}",
  ".vp-bg-g5{background:linear-gradient(90deg,var(--soft),var(--surface),var(--soft))}",
  ".vp-bg-g6{background:conic-gradient(from 210deg at 70% 30%,color-mix(in srgb,var(--accent) 30%,var(--bg)),var(--bg),color-mix(in srgb,var(--accent) 18%,var(--bg)),var(--bg),color-mix(in srgb,var(--accent) 30%,var(--bg)))}",
  ".vp-bg-colour{background:var(--s-bg)}",
  // A creator's own gradient: its colours come in as checked #rrggbb.
  ".vp-bg-blend{background:linear-gradient(var(--bg-angle,135deg),var(--bg-a),var(--bg-b))}",
  ".vp-bg-blend-radial{background:radial-gradient(circle at 30% 20%,var(--bg-a),var(--bg-b) 75%)}",
  // Soft blurred blobs of colour behind the content.
  ".vp-bg-glow{background:var(--s-bg);isolation:isolate}",
  ".vp-bg-glow::after{content:'';position:absolute;inset:-15%;z-index:-1;pointer-events:none;background:radial-gradient(38% 48% at 18% 22%,var(--g1),transparent 70%),radial-gradient(42% 52% at 82% 18%,var(--g2),transparent 70%),radial-gradient(48% 48% at 55% 88%,var(--g3),transparent 70%);filter:blur(56px);opacity:.55}",
  ".vp-bg-glow-strong::after{opacity:.9}",
  ".vp-bg-img{isolation:isolate}",
  ".vp-bg-img>.vp-bgimg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-2}",
  ".vp-bg-blur>.vp-bgimg{filter:blur(var(--bg-blur));transform:scale(1.08)}",
  ".vp-bg-img::before{content:'';position:absolute;inset:0;background:#000;opacity:var(--ov,0);z-index:-1}",
  ".vp-bg-dark{--s-text:#fff;--s-muted:rgb(255 255 255/.82);--s-card:rgb(255 255 255/.1);--s-border:rgb(255 255 255/.24);--s-accent:#fff}",
  ".vp-cs-flat .vp-card{border-color:transparent;box-shadow:none;background:var(--s-card)}",
  ".vp-cs-bordered .vp-card{border-color:var(--s-border);box-shadow:none;background:var(--s-card)}",
  ".vp-cs-elevated .vp-card{border-color:color-mix(in srgb,var(--s-border) 55%,transparent);box-shadow:var(--shadow);background:var(--s-card)}",
  ".vp-cs-glass .vp-card{background:color-mix(in srgb,var(--s-card) 72%,transparent);border-color:color-mix(in srgb,var(--s-text) 11%,transparent);box-shadow:var(--shadow);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}",
  "@media (hover:hover) and (prefers-reduced-motion:no-preference){.vp-hv-lift .vp-card:hover{transform:translateY(-6px);box-shadow:0 22px 44px -22px rgb(15 23 42/.45)}.vp-hv-zoom .vp-card img{transition:transform .5s var(--ease)}.vp-hv-zoom .vp-card:hover img{transform:scale(1.05)}.vp-hv-glow .vp-card:hover{box-shadow:0 0 0 1px var(--s-accent),0 12px 36px -12px color-mix(in srgb,var(--s-accent) 60%,transparent)}}",
  ".vp-hv-none .vp-card:hover{transform:none}",
  "[data-anim] .vp-wrap{transition-delay:var(--anim-delay,0ms)}",
  ...dividerCss(),
  ...deviceCss("t"),
  ...deviceCss("p"),
].flatMap((rule) =>
  // Rules written together are kept apart, so each can be left out alone.
  rule.startsWith("@media") ? [rule] : rule.split(/(?<=\})(?=\.)/u),
);

/** Classes `sectionLook` gives, as they appear in the rules. */
const OWN_CLASS = /\.(vp-(?:w|al|pt|pb|bg|cs|dt|db|hv|t|p)-[a-z0-9-]+)/gu;

/**
 * The CSS for the design classes a page's sections use: a page carries
 * only what it needs (every rule when `used` is left out, as in the
 * editor).
 */
export function sectionStyleCss(used?: ReadonlySet<string>): string {
  if (!used) return SECTION_STYLE_RULES.join("\n");
  return SECTION_STYLE_RULES.filter((rule) =>
    [...rule.matchAll(OWN_CLASS)].every((match) => used.has(match[1]!)),
  ).join("\n");
}

function deviceClasses(prefix: "t" | "p", override: SiteDeviceOverride) {
  const classes: string[] = [];
  if (override.hidden) classes.push(`vp-${prefix}-hide`);
  if (override.spacingTop)
    classes.push(`vp-${prefix}-pt-${override.spacingTop}`);
  if (override.spacingBottom) {
    classes.push(`vp-${prefix}-pb-${override.spacingBottom}`);
  }
  if (override.align) classes.push(`vp-${prefix}-al-${override.align}`);
  if (override.columns) classes.push(`vp-${prefix}-cols-${override.columns}`);
  if (override.headingScale) {
    classes.push(`vp-${prefix}-hs-${override.headingScale}`);
  }
  return classes;
}

/** The colour halfway between two #rrggbb colours. */
export function mixHex(a: string, b: string): string {
  const part = (at: number) =>
    Math.round(
      (Number.parseInt(a.slice(at, at + 2), 16) +
        Number.parseInt(b.slice(at, at + 2), 16)) /
        2,
    )
      .toString(16)
      .padStart(2, "0");
  return `#${part(1)}${part(3)}${part(5)}`;
}

/** Whether white words read better than dark ones on `hex`. */
export function wantsLightText(hex: string): boolean {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  // White wins when it gives more contrast than near-black.
  return 1.05 / (luminance + 0.05) > (luminance + 0.05) / 0.06;
}

export interface SectionLook {
  classes: string[];
  /** Custom properties for the section's own `style` attribute. */
  style: string;
  /** The background picture, drawn first inside the section. */
  backdrop: Html | null;
  /** The section's own link name, when set. */
  anchor: string | null;
}

/** A section's design as classes, its own variables and its backdrop. */
export function sectionLook(
  section: {
    style?: SiteSectionStyle | undefined;
    responsive?: SiteSectionResponsive | undefined;
  },
  /** For the background picture's smaller copies; left out, none. */
  context: Pick<SiteRenderContext, "imageUrl"> = {},
): SectionLook {
  const style = section.style ?? {};
  const classes: string[] = [];
  const variables: string[] = [];
  let backdrop: Html | null = null;
  /** Light or dark words, whichever reads better on `hex`. */
  const readableOn = (hex: string) => {
    if (wantsLightText(hex)) classes.push("vp-bg-dark");
    else {
      variables.push(
        "--s-text:#111827;--s-muted:#374151;--s-card:rgb(255 255 255/.6);--s-border:rgb(17 24 39/.16)",
      );
    }
  };
  if (style.width && style.width !== "normal")
    classes.push(`vp-w-${style.width}`);
  if (style.align === "center") classes.push("vp-al-center");
  if (style.spacingTop) classes.push(`vp-pt-${style.spacingTop}`);
  if (style.spacingBottom) classes.push(`vp-pb-${style.spacingBottom}`);
  const background = style.background;
  if (background?.kind === "gradient") {
    classes.push(`vp-bg-g${background.preset}`);
  } else if (background?.kind === "colour") {
    classes.push("vp-bg-colour");
    variables.push(`--s-bg:${background.value}`);
    readableOn(background.value);
  } else if (background?.kind === "blend") {
    classes.push(
      background.shape === "radial" ? "vp-bg-blend-radial" : "vp-bg-blend",
    );
    variables.push(
      `--bg-a:${background.from};--bg-b:${background.to};--bg-angle:${background.angle}deg`,
    );
    readableOn(mixHex(background.from, background.to));
  } else if (background?.kind === "glow") {
    classes.push("vp-bg-glow");
    if (background.strength === "strong") classes.push("vp-bg-glow-strong");
    const [g1, g2 = g1, g3 = g2] = background.colours;
    variables.push(
      `--s-bg:${background.base};--g1:${g1};--g2:${g2};--g3:${g3}`,
    );
    readableOn(background.base);
  } else if (background?.kind === "image" && background.image.src) {
    classes.push("vp-bg-img");
    if (background.blur) {
      classes.push("vp-bg-blur");
      variables.push(`--bg-blur:${background.blur}px`);
    }
    variables.push(`--ov:${background.overlay / 100}`);
    if (background.overlay >= 40) classes.push("vp-bg-dark");
    const srcset = imageSrcSet(background.image, context);
    backdrop = html`<img
      class="vp-bgimg"
      src="${background.image.src}"
      ${srcset ? html`srcset="${srcset}" sizes="100vw"` : null}
      alt="${background.image.alt}"
      loading="lazy"
      decoding="async"
    />`;
  }
  if (style.card) classes.push(`vp-cs-${style.card}`);
  if (style.dividerTop) {
    classes.push(`vp-dt-${style.dividerTop}`);
    if (style.dividerTopColour) {
      variables.push(`--edge-t:${style.dividerTopColour}`);
    }
  }
  if (style.dividerBottom) {
    classes.push(`vp-db-${style.dividerBottom}`);
    if (style.dividerBottomColour) {
      variables.push(`--edge-b:${style.dividerBottomColour}`);
    }
  }
  // Last, so it wins over what a background chose.
  if (style.textColour) {
    variables.push(
      `--s-text:${style.textColour};--s-muted:color-mix(in srgb,${style.textColour} 78%,transparent)`,
    );
  }
  if (style.hover) classes.push(`vp-hv-${style.hover}`);
  if (style.animationDelay) {
    variables.push(`--anim-delay:${style.animationDelay}ms`);
  }
  if (section.responsive?.tablet) {
    classes.push(...deviceClasses("t", section.responsive.tablet));
  }
  if (section.responsive?.phone) {
    classes.push(...deviceClasses("p", section.responsive.phone));
  }
  return {
    classes,
    style: variables.join(";"),
    backdrop,
    anchor: style.anchor ?? null,
  };
}
