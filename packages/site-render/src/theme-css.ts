import { siteFont } from "./fonts.ts";
import type {
  SiteBrand,
  SiteLook,
  SiteMotionLevel,
  SiteTheme,
  SiteThemeColours,
} from "@veolms/contracts";
import { SITE_THEMES } from "@veolms/contracts";

function colourVariables(colours: SiteThemeColours): string {
  return [
    `--bg:${colours.bg}`,
    `--surface:${colours.surface}`,
    `--text:${colours.text}`,
    `--muted:${colours.muted}`,
    `--border:${colours.border}`,
    `--accent:${colours.accent}`,
    `--on-accent:${colours.onAccent}`,
    `--soft:${colours.soft}`,
    `--inverse-bg:${colours.inverseBg}`,
    `--inverse-text:${colours.inverseText}`,
    `--inverse-muted:${colours.inverseMuted}`,
  ].join(";");
}

const BUTTON_RADIUS: Record<SiteTheme["buttonStyle"], string> = {
  pill: "999px",
  square: "8px",
  outline: "4px",
  soft: "12px",
  gradient: "999px",
};

const SHADOW: Record<SiteTheme["shadow"], string> = {
  none: "none",
  soft: "0 12px 32px -14px rgb(15 23 42/.22)",
  strong: "0 26px 56px -22px rgb(15 23 42/.42)",
};

/**
 * The theme as CSS variables on `.vp-site`. `data-mode` picks light, dark,
 * or (for "system") whatever the visitor's device prefers, with no script.
 */
const BRAND_BUTTON_RADIUS: Record<string, string> = {
  square: "6px",
  rounded: "14px",
  pill: "999px",
};
const BRAND_CORNERS: Record<string, string> = {
  none: "0px",
  sm: "8px",
  md: "16px",
  lg: "26px",
};

/** Whether white words read better than near-black ones on `hex`. */
function lightWordsOn(hex: string): boolean {
  const channel = (at: number) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05) > (luminance + 0.05) / 0.06;
}

/** The brand's own variables, laid over the theme's (light and dark). */
function brandCss(brand: SiteBrand | undefined): string[] {
  if (!brand) return [];
  const shared: string[] = [];
  if (brand.buttonShape) {
    shared.push(`--btn-radius:${BRAND_BUTTON_RADIUS[brand.buttonShape]}`);
  }
  if (brand.corners) shared.push(`--radius:${BRAND_CORNERS[brand.corners]}`);
  const heading = siteFont(brand.headingFont);
  const body = siteFont(brand.bodyFont);
  if (heading) shared.push(`--font-heading:${heading.stack}`);
  if (body) {
    shared.push(`--font-body:${body.stack}`, `--font-eyebrow:${body.stack}`);
  }
  const colour = brand.colour;
  const accent = colour
    ? [
        `--accent:${colour}`,
        `--on-accent:${lightWordsOn(colour) ? "#ffffff" : "#111827"}`,
        `--soft:color-mix(in srgb,${colour} 14%,var(--bg))`,
      ]
    : [];
  const rules: string[] = [];
  if (shared.length || accent.length) {
    rules.push(`.vp-site{${[...shared, ...accent].join(";")}}`);
  }
  if (accent.length) {
    rules.push(
      `.vp-site[data-mode="dark"]{${accent.join(";")}}`,
      `@media (prefers-color-scheme:dark){.vp-site[data-mode="system"]{${accent.join(";")}}}`,
    );
  }
  return rules;
}

export function themeCss(theme: SiteTheme, brand?: SiteBrand): string {
  const heading = siteFont(theme.fontIds?.heading)?.stack;
  const body = siteFont(theme.fontIds?.body)?.stack;
  const pops = theme.style?.pops ?? [];
  const shared = [
    `--font-heading:${heading ?? theme.fonts.heading}`,
    `--font-body:${body ?? theme.fonts.body}`,
    `--font-eyebrow:${theme.fonts.eyebrow.includes("monospace") ? theme.fonts.eyebrow : (body ?? theme.fonts.eyebrow)}`,
    ...pops.map((colour, index) => `--pop${index + 1}:${colour}`),
    `--heading-weight:${theme.headingWeight}`,
    `--heading-tracking:${theme.headingTracking}`,
    `--hs:${theme.headingScale}`,
    `--radius:${theme.radius}px`,
    `--btn-radius:${BUTTON_RADIUS[theme.buttonStyle]}`,
    `--shadow:${SHADOW[theme.shadow]}`,
    `--width:${theme.width}px`,
  ].join(";");
  const dark = `${colourVariables(theme.dark)};color-scheme:dark`;
  return [
    `.vp-site{${shared};${colourVariables(theme.light)};color-scheme:light}`,
    `.vp-site[data-mode="dark"]{${dark}}`,
    `@media (prefers-color-scheme:dark){.vp-site[data-mode="system"]{${dark}}}`,
    ...brandCss(brand),
  ].join("\n");
}

/** The motion a page uses: the site's own choice, else its theme's. */
export function motionLevel(look: SiteLook): SiteMotionLevel {
  return look.motion ?? SITE_THEMES[look.themeId].motion;
}

/**
 * The attributes the page's outer element carries, which pick the theme's
 * button, card and motion styles. The editor puts the same ones on its
 * preview, so both look alike.
 */
export function siteAttributes(look: SiteLook): Record<string, string> {
  const theme = SITE_THEMES[look.themeId];
  const style = theme.style ?? {};
  const attributes: Record<string, string> = {
    "data-mode": look.colourMode,
    "data-btn": theme.buttonStyle,
    "data-card": theme.cardStyle,
    "data-motion": motionLevel(look),
  };
  // The direction's signature details (SiteThemeStyle).
  if (style.texture) attributes["data-texture"] = style.texture;
  if (style.numbered) attributes["data-num"] = "";
  if (style.capitals) attributes["data-caps"] = "";
  if (style.eyebrow && style.eyebrow !== "plain") {
    attributes["data-eyebrow"] = style.eyebrow;
  }
  if (style.accent) attributes["data-accent"] = style.accent;
  if (style.brutal) attributes["data-brutal"] = "";
  if (style.arrow) attributes["data-arrow"] = "";
  if (style.pops) attributes["data-pops"] = "";
  return attributes;
}

const MONO =
  'ui-monospace,"SFMono-Regular","Cascadia Mono",Menlo,Consolas,monospace';
/** A tile of film grain: dark specks for light pages, light for dark. */
const grain = (ink: string) =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 ${ink} 0 0 0 0 ${ink} 0 0 0 0 ${ink} 0 0 0 .07 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;
const DARK = `.vp-site[data-mode="dark"]`;

/**
 * The design directions' details (SiteThemeStyle), switched on by the
 * attributes `siteAttributes` sets. Rules that set a section background
 * are wrapped in :where() so a section's own background still wins.
 */
const DIRECTION_CSS = `
.vp-site{counter-reset:vpn}
.vp-em{font-style:italic;color:var(--s-accent)}
.vp-mark{background:linear-gradient(transparent 56%,var(--pop2,color-mix(in srgb,var(--s-accent) 30%,transparent)) 56%);color:inherit;padding:0 .06em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
${DARK} .vp-mark{background:linear-gradient(transparent 56%,color-mix(in srgb,var(--pop2,var(--s-accent)) 42%,transparent) 56%)}
.vp-site[data-accent="gradient"] .vp-em{font-style:normal;background:linear-gradient(100deg,var(--s-accent),color-mix(in srgb,var(--s-accent) 35%,var(--s-text)));-webkit-background-clip:text;background-clip:text;color:transparent}
.vp-site[data-accent="colour"] .vp-em{font-style:normal}
.vp-site[data-accent="underline"] .vp-em{font-style:normal;text-decoration:underline wavy var(--s-accent);text-decoration-thickness:.07em;text-underline-offset:.16em;text-decoration-skip-ink:none}
.vp-site[data-accent="outline"] .vp-em{font-style:normal;color:transparent;-webkit-text-stroke:max(1.5px,.025em) var(--s-text)}
.vp-site[data-texture="grain"]{--grain:${grain("0")}}
${DARK}[data-texture="grain"]{--grain:${grain("1")}}
@media (prefers-color-scheme:dark){.vp-site[data-mode="system"][data-texture="grain"]{--grain:${grain("1")}}}
:where(.vp-site[data-texture="grain"]) .vp-s{background-image:var(--grain);background-size:180px}
:where(.vp-site[data-texture="grid"]) :is(.vp-hero,.vp-cta,.vp-countdown){background-image:radial-gradient(ellipse 62% 58% at 50% 32%,transparent 25%,var(--s-bg) 78%),linear-gradient(color-mix(in srgb,var(--s-text) 8%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--s-text) 8%,transparent) 1px,transparent 1px);background-size:100% 100%,56px 56px,56px 56px;background-position:center,center top,center top}
:where(.vp-site[data-texture="dots"]) :is(.vp-hero,.vp-cta,.vp-stats,.vp-countdown){background-image:radial-gradient(ellipse 60% 62% at 50% 30%,transparent 20%,var(--s-bg) 80%),radial-gradient(circle,color-mix(in srgb,var(--s-text) 20%,transparent) 1.2px,transparent 1.7px);background-size:100% 100%,22px 22px}
.vp-site[data-texture="mesh"]{--mesh:62%}
${DARK}[data-texture="mesh"]{--mesh:16%}
@media (prefers-color-scheme:dark){.vp-site[data-mode="system"][data-texture="mesh"]{--mesh:16%}}
:where(.vp-site[data-texture="mesh"]) .vp-tone-default{background-image:radial-gradient(38% 52% at 12% 18%,color-mix(in srgb,var(--pop1,#ffd6c2) var(--mesh),transparent),transparent 72%),radial-gradient(34% 46% at 88% 14%,color-mix(in srgb,var(--pop2,#d9ccff) var(--mesh),transparent),transparent 72%),radial-gradient(46% 56% at 72% 96%,color-mix(in srgb,var(--pop3,#c7ecff) var(--mesh),transparent),transparent 72%)}
:where(.vp-site[data-texture="mesh"]) .vp-tone-default:nth-of-type(even){background-image:radial-gradient(40% 50% at 86% 30%,color-mix(in srgb,var(--pop1,#ffd6c2) var(--mesh),transparent),transparent 72%),radial-gradient(40% 56% at 10% 80%,color-mix(in srgb,var(--pop3,#c7ecff) var(--mesh),transparent),transparent 72%)}
.vp-site[data-num] .vp-head::before{counter-increment:vpn;content:"[" counter(vpn,decimal-leading-zero) "]";display:block;margin-bottom:14px;font:500 .8rem/1 ${MONO};letter-spacing:.04em;color:var(--s-muted)}
.vp-site[data-caps] :is(.vp-hero h1,.vp-s h2){text-transform:uppercase;line-height:.96}
.vp-site[data-eyebrow="mono"] .vp-eyebrow{font:500 .8rem/1.4 ${MONO};letter-spacing:.04em;color:var(--s-text)}
.vp-site[data-eyebrow="mono"] .vp-eyebrow::before{content:"("}
.vp-site[data-eyebrow="mono"] .vp-eyebrow::after{content:")"}
.vp-site[data-eyebrow="pill"] .vp-eyebrow{display:inline-flex;align-items:center;gap:8px;padding:5px 14px 5px 10px;border:1px solid var(--s-border);border-radius:999px;background:color-mix(in srgb,var(--s-text) 5%,transparent);color:var(--s-text);font-size:.82rem;font-weight:600;letter-spacing:0;text-transform:none}
.vp-site[data-eyebrow="pill"] .vp-eyebrow::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--s-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--s-accent) 22%,transparent)}
.vp-site[data-eyebrow="bubble"] .vp-eyebrow{display:inline-block;padding:7px 16px 15px;background:var(--s-accent);color:var(--s-bg);font-size:.78rem;letter-spacing:.1em;clip-path:polygon(0 0,100% 0,100% 76%,30% 76%,20% 100%,19% 76%,0 76%)}
.vp-site[data-eyebrow="sticker"] .vp-eyebrow{display:inline-block;padding:6px 14px;border-radius:999px;background:var(--pop2,var(--soft));color:#161616;letter-spacing:.04em;rotate:-2.5deg}
.vp-site[data-brutal][data-eyebrow="sticker"] .vp-eyebrow{border:2px solid #000;box-shadow:3px 3px 0 #000}
.vp-site[data-arrow] .vp-btn--primary::after{content:"\\2192";display:inline-grid;place-items:center;width:30px;height:30px;margin:-6px -14px -6px 4px;border-radius:calc(var(--btn-radius)*.7);background:color-mix(in srgb,currentColor 16%,transparent);font-weight:700}
.vp-site[data-pops] :is(.vp-features .vp-card,.vp-stats .vp-card):nth-child(3n+1){--s-card:var(--pop1)}
.vp-site[data-pops] :is(.vp-features .vp-card,.vp-stats .vp-card):nth-child(3n+2){--s-card:var(--pop2)}
.vp-site[data-pops] :is(.vp-features .vp-card,.vp-stats .vp-card):nth-child(3n){--s-card:var(--pop3)}
.vp-site[data-pops] :is(.vp-features .vp-card,.vp-stats .vp-card){--s-text:#161616;--s-muted:#3b3b3b;--s-accent:#161616;color:#161616;background:var(--s-card)}
.vp-site[data-pops] .vp-links-list>:nth-child(3n+2) .vp-btn--secondary{background:var(--pop1);color:#161616;border-color:transparent}
.vp-site[data-pops] .vp-links-list>:nth-child(3n) .vp-btn--secondary{background:var(--pop2);color:#161616;border-color:transparent}
.vp-site[data-pops] .vp-links-list>:nth-child(3n+1) .vp-btn--secondary{background:var(--pop3);color:#161616;border-color:transparent}
.vp-site[data-pops] .vp-links-list .vp-btn{min-height:58px;font-size:1.02rem}
.vp-site[data-pops] .vp-links-photo{box-shadow:0 0 0 6px var(--s-bg),0 0 0 12px var(--pop2)}
.vp-site[data-brutal] .vp-card,.vp-site[data-brutal] .vp-hero-img{border:2px solid var(--s-text);box-shadow:6px 6px 0 var(--s-text)}
.vp-site[data-brutal] .vp-btn{border:2px solid var(--s-text);box-shadow:4px 4px 0 var(--s-text);transition:transform .15s,box-shadow .15s}
.vp-site[data-brutal] .vp-btn--primary{background:var(--pop1,var(--accent));color:#161616}
.vp-site[data-brutal] .vp-btn:hover{transform:translate(-2px,-2px);box-shadow:6px 6px 0 var(--s-text);filter:none}
.vp-site[data-brutal] a.vp-card:hover,.vp-site[data-brutal][data-motion="lively"] .vp-card:hover{transform:translate(-3px,-3px);box-shadow:9px 9px 0 var(--s-text)}
`;

/** What every page needs, whatever its sections. */
export const BASE_CSS = `
.vp-sample{display:block;overflow:hidden}
.vp-site{margin:0;background:var(--bg);color:var(--text);font-family:var(--font-body);font-size:1rem;line-height:1.6;-webkit-text-size-adjust:100%;text-rendering:optimizeLegibility;--ease:cubic-bezier(.16,1,.3,1)}
.vp-site *,.vp-site *::before,.vp-site *::after{box-sizing:border-box}
.vp-site img{max-width:100%}
.vp-s{background:var(--s-bg);color:var(--s-text);padding-block:var(--s-pad);position:relative;overflow:clip}
.vp-wrap{max-width:var(--width);margin-inline:auto;padding-inline:clamp(16px,4vw,32px)}
.vp-sp-sm{--s-pad:clamp(28px,5vw,40px)}
.vp-sp-md{--s-pad:clamp(48px,8vw,80px)}
.vp-sp-lg{--s-pad:clamp(68px,11vw,120px)}
.vp-tone-default{--s-bg:var(--bg);--s-text:var(--text);--s-muted:var(--muted);--s-card:var(--surface);--s-border:var(--border);--s-accent:var(--accent)}
.vp-tone-muted{--s-bg:var(--surface);--s-text:var(--text);--s-muted:var(--muted);--s-card:var(--bg);--s-border:var(--border);--s-accent:var(--accent)}
.vp-tone-accent{--s-bg:var(--soft);--s-text:var(--text);--s-muted:var(--muted);--s-card:var(--surface);--s-border:var(--border);--s-accent:var(--text)}
.vp-tone-brand{--s-bg:var(--accent);--s-text:var(--on-accent);--s-muted:color-mix(in srgb,var(--on-accent) 84%,var(--accent));--s-card:color-mix(in srgb,var(--on-accent) 9%,var(--accent));--s-border:color-mix(in srgb,var(--on-accent) 26%,var(--accent));--s-accent:var(--on-accent)}
.vp-tone-inverse{--s-bg:var(--inverse-bg);--s-text:var(--inverse-text);--s-muted:var(--inverse-muted);--s-card:color-mix(in srgb,var(--inverse-text) 8%,var(--inverse-bg));--s-border:color-mix(in srgb,var(--inverse-text) 20%,var(--inverse-bg));--s-accent:var(--inverse-text)}
.vp-head{margin-bottom:clamp(24px,4vw,44px);max-width:46rem}
.vp-h2{font-family:var(--font-heading);font-weight:var(--heading-weight);letter-spacing:var(--heading-tracking);font-size:calc(clamp(1.6rem,4vw,2.5rem)*var(--hs));line-height:1.12;margin:0;text-wrap:balance}
.vp-lead{color:var(--s-muted);font-size:1.08rem;margin:12px 0 0}
.vp-eyebrow{font-family:var(--font-eyebrow);color:var(--s-accent);font-weight:700;font-size:.85rem;letter-spacing:.08em;text-transform:uppercase;margin:0 0 14px}
.vp-actions{display:flex;flex-wrap:wrap;gap:12px}
.vp-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:12px 24px;border-radius:var(--btn-radius);font-weight:700;line-height:1.2;text-align:center;text-decoration:none;border:2px solid var(--accent);transition:filter .15s,transform .2s var(--ease),box-shadow .2s,background-color .15s,color .15s}
.vp-btn--primary{background:var(--accent);color:var(--on-accent)}
.vp-btn--secondary{background:transparent;color:var(--s-text);border-color:var(--s-border)}
.vp-site[data-btn="outline"] .vp-btn--primary{background:transparent;color:var(--s-text);border-color:var(--s-text)}
.vp-site[data-btn="outline"] .vp-btn--primary:hover{background:var(--s-text);color:var(--s-bg)}
.vp-site[data-btn="soft"] .vp-btn--primary{background:color-mix(in srgb,var(--s-accent) 16%,var(--s-bg));color:var(--s-text);border-color:transparent}
.vp-site[data-btn="gradient"] .vp-btn--primary{background:linear-gradient(135deg,var(--accent),color-mix(in srgb,var(--accent) 78%,var(--text)));border-color:transparent;box-shadow:0 10px 24px -12px var(--accent)}
.vp-tone-inverse .vp-btn--primary,.vp-tone-brand .vp-btn--primary,.vp-site[data-btn] .vp-tone-inverse .vp-btn--primary,.vp-site[data-btn] .vp-tone-brand .vp-btn--primary{background:var(--s-text);color:var(--s-bg);border-color:var(--s-text)}
.vp-btn:hover{filter:brightness(1.08)}
.vp-btn:focus-visible{outline:3px solid var(--s-accent);outline-offset:3px}
.vp-card{border-radius:var(--radius);background:var(--s-card);border:1px solid var(--s-border);box-shadow:none;transition:transform .35s var(--ease),box-shadow .35s var(--ease),border-color .2s}
.vp-site[data-card="flat"] .vp-card{border-color:transparent}
.vp-site[data-card="elevated"] .vp-card{border-color:color-mix(in srgb,var(--s-border) 55%,transparent);box-shadow:var(--shadow)}
.vp-site[data-card="glass"] .vp-card{background:color-mix(in srgb,var(--s-card) 72%,transparent);border-color:color-mix(in srgb,var(--s-text) 11%,transparent);box-shadow:var(--shadow);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.vp-site[data-card="gradient"] .vp-card{border-color:transparent;background:linear-gradient(var(--s-card),var(--s-card)) padding-box,linear-gradient(135deg,var(--s-accent),var(--s-border)) border-box}
.vp-site[data-card="minimal"] .vp-card{background:transparent;border-color:transparent}
${DIRECTION_CSS}
.vp-note{border:1px dashed var(--s-border);border-radius:var(--radius);padding:16px;color:var(--s-muted);margin:0;text-align:center}
@media (max-width:719px){.vp-hide-phone{display:none}}
@media (min-width:720px){.vp-hide-desktop{display:none}}
.vp-site[data-motion="lively"] .vp-card:hover{transform:translateY(-6px);box-shadow:0 22px 44px -22px rgb(15 23 42/.45)}
.vp-site[data-motion="lively"] .vp-btn:hover{transform:translateY(-2px)}
.vp-site[data-motion="subtle"] a.vp-card:hover{transform:translateY(-3px)}
.vp-js .vp-site:not([data-motion="off"]) [data-anim] .vp-wrap{transition:opacity .8s var(--ease),transform .8s var(--ease),filter .8s var(--ease)}
.vp-js .vp-site:not([data-motion="off"]) [data-anim]:not(.vp-in) .vp-wrap{opacity:0}
.vp-js .vp-site:not([data-motion="off"]) [data-anim="auto"]:not(.vp-in) .vp-wrap,.vp-js .vp-site:not([data-motion="off"]) [data-anim="fade-up"]:not(.vp-in) .vp-wrap{transform:translateY(28px)}
.vp-js .vp-site:not([data-motion="off"]) [data-anim="zoom"]:not(.vp-in) .vp-wrap{transform:scale(.94)}
.vp-js .vp-site:not([data-motion="off"]) [data-anim="slide-left"]:not(.vp-in) .vp-wrap{transform:translateX(48px)}
.vp-js .vp-site:not([data-motion="off"]) [data-anim="slide-right"]:not(.vp-in) .vp-wrap{transform:translateX(-48px)}
.vp-js .vp-site:not([data-motion="off"]) [data-anim="blur"]:not(.vp-in) .vp-wrap{filter:blur(12px)}
.vp-js .vp-site[data-motion="lively"] [data-anim] .vp-card{transition:opacity .7s var(--ease),transform .7s var(--ease),box-shadow .35s var(--ease);transition-delay:calc(var(--i,0)*90ms + 120ms)}
.vp-js .vp-site[data-motion="lively"] [data-anim]:not(.vp-in) .vp-card{opacity:0;transform:translateY(22px)}
@media (prefers-reduced-motion:reduce){.vp-site *{transition:none!important;scroll-behavior:auto!important;animation:none!important}}
`;

/**
 * The page's only script. Offer clocks always tick. When the page moves,
 * sections are revealed as they scroll into view, their cards staggered,
 * and numbers count up; without it (blocked, old browser, reduced motion)
 * everything is simply shown.
 */
export const MOTION_SCRIPT = `(function(){document.querySelectorAll("[data-countdown]").forEach(function(el){var end;var h=el.getAttribute("data-hours");if(h){var key="vp-cd-"+el.getAttribute("data-key");var start=0;try{start=Number(localStorage.getItem(key))||0;if(!start){start=Date.now();localStorage.setItem(key,String(start))}}catch(x){start=Date.now()}end=start+Number(h)*3600000}else{end=Date.parse(el.getAttribute("data-end")||"")}if(!isFinite(end))return;var parts=el.querySelectorAll("[data-unit]");var timer=0;function pad(n){return n<10?"0"+n:String(n)}function tick(){var left=Math.max(0,end-Date.now());var t=Math.floor(left/1000);var v=[Math.floor(t/86400),Math.floor(t%86400/3600),Math.floor(t%3600/60),t%60];parts.forEach(function(p,i){p.textContent=pad(v[i])});if(left<=0){el.setAttribute("data-ended","");clearInterval(timer)}}timer=setInterval(tick,1000);tick()});var d=document.documentElement;if(!("IntersectionObserver" in window)||matchMedia("(prefers-reduced-motion: reduce)").matches)return;var s=document.querySelector(".vp-site");if(!s||s.getAttribute("data-motion")==="off")return;d.classList.add("vp-js");function count(el){var m=/^([^0-9]*)([0-9][0-9,.]*)(.*)$/.exec(el.textContent||"");if(!m)return;var digits=m[2].replace(/,/g,"");var to=parseFloat(digits);if(!isFinite(to))return;var dec=(digits.split(".")[1]||"").length;var group=m[2].indexOf(",")>=0;var t0=0;function fmt(v){return group?v.toLocaleString("en-IN",{minimumFractionDigits:dec,maximumFractionDigits:dec}):v.toFixed(dec)}function tick(now){if(!t0)t0=now;var k=Math.min(1,(now-t0)/1400);var e=1-Math.pow(1-k,3);el.textContent=m[1]+fmt(to*e)+m[3];if(k<1)requestAnimationFrame(tick)}requestAnimationFrame(tick)}var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add("vp-in");e.target.querySelectorAll("[data-count]").forEach(count);io.unobserve(e.target)}})},{rootMargin:"0px 0px -6% 0px"});document.querySelectorAll("[data-anim]").forEach(function(el){el.querySelectorAll(".vp-card").forEach(function(c,i){c.style.setProperty("--i",String(i%6))});io.observe(el)})})();`;
