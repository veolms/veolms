import type { SiteSampleImage } from "@veolms/contracts";
import { html, raw, type Html } from "./html.ts";

/**
 * Sample pictures for templates: simple drawings in the section's own
 * colours (CSS variables), so they suit every theme and band, cost no
 * download and carry no licence. Each says "replace me" by being plainly
 * a sketch; the editor says so too.
 */

/** A vertical gradient from the accent to the soft tint, by id. */
function wash(id: string, from = "var(--s-accent)", to = "var(--soft)") {
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:${from}"/><stop offset="1" style="stop-color:${to}"/></linearGradient></defs>`;
}

const PERSON = (x: number, y: number, scale: number, fill: string) =>
  `<g transform="translate(${x} ${y}) scale(${scale})" style="fill:${fill}"><circle cx="0" cy="-58" r="34"/><path d="M-70 60 C -64 0 -34 -18 0 -18 C 34 -18 64 0 70 60 Z"/></g>`;

/**
 * Sample photos (Pexels licence, see assets/samples/CREDITS.json), served
 * by the API next to the pages. Without a place to serve them the drawing
 * of the same kind is shown.
 */
export const SAMPLE_PHOTOS: Partial<Record<SiteSampleImage, string>> = {
  "teacher-woman": "teacher-woman.webp",
  "teacher-woman-2": "teacher-woman-2.webp",
  "teacher-man": "teacher-man.webp",
  learner: "learner.webp",
  team: "team.webp",
  workspace: "workspace.webp",
};

/** Whether `file` is one of the sample photos (for the route serving them). */
export function isSamplePhoto(file: string): boolean {
  return Object.values(SAMPLE_PHOTOS).includes(file);
}

const PORTRAIT_ART = {
  box: [400, 500] as [number, number],
  body: "",
};

const ART: Record<SiteSampleImage, { box: [number, number]; body: string }> = {
  "teacher-woman": PORTRAIT_ART,
  "teacher-woman-2": PORTRAIT_ART,
  "teacher-man": PORTRAIT_ART,
  portrait: {
    box: [400, 500],
    body: `${wash("g")}<rect width="400" height="500" style="fill:url(#g);opacity:.35"/><circle cx="300" cy="110" r="120" style="fill:var(--s-accent);opacity:.18"/><circle cx="200" cy="235" r="74" style="fill:var(--s-text);opacity:.78"/><path d="M58 500 C 66 380 140 330 200 330 C 260 330 334 380 342 500 Z" style="fill:var(--s-text);opacity:.78"/><rect x="24" y="444" width="118" height="32" rx="16" style="fill:var(--s-card);opacity:.92"/><circle cx="46" cy="460" r="7" style="fill:var(--s-accent)"/><rect x="60" y="455" width="66" height="10" rx="5" style="fill:var(--s-muted);opacity:.6"/>`,
  },
  learner: {
    box: [400, 300],
    body: `${wash("g")}<rect width="400" height="300" style="fill:url(#g);opacity:.3"/><circle cx="330" cy="60" r="70" style="fill:var(--s-accent);opacity:.16"/><rect x="0" y="228" width="400" height="72" style="fill:var(--s-text);opacity:.12"/>${PERSON(122, 190, 1, "var(--s-text)")}<rect x="190" y="132" width="150" height="96" rx="8" style="fill:var(--s-text);opacity:.85"/><rect x="200" y="142" width="130" height="76" rx="4" style="fill:var(--s-accent);opacity:.75"/><path d="M175 228 H355 L345 236 H185 Z" style="fill:var(--s-text);opacity:.85"/><rect x="62" y="208" width="26" height="22" rx="4" style="fill:var(--s-card)"/>`,
  },
  device: {
    box: [400, 300],
    body: `${wash("g")}<rect width="400" height="300" style="fill:url(#g);opacity:.22"/><rect x="58" y="46" width="284" height="184" rx="12" style="fill:var(--s-text);opacity:.9"/><rect x="70" y="58" width="180" height="112" rx="6" style="fill:var(--s-accent)"/><circle cx="160" cy="114" r="20" style="fill:#fff;opacity:.92"/><path d="M154 103 L172 114 L154 125 Z" style="fill:var(--s-accent)"/><rect x="70" y="180" width="180" height="6" rx="3" style="fill:#fff;opacity:.25"/><rect x="70" y="180" width="96" height="6" rx="3" style="fill:#fff;opacity:.85"/><rect x="70" y="196" width="120" height="8" rx="4" style="fill:#fff;opacity:.5"/><rect x="262" y="60" width="68" height="18" rx="5" style="fill:#fff;opacity:.22"/><rect x="262" y="86" width="68" height="18" rx="5" style="fill:#fff;opacity:.12"/><rect x="262" y="112" width="68" height="18" rx="5" style="fill:#fff;opacity:.12"/><rect x="262" y="138" width="68" height="18" rx="5" style="fill:#fff;opacity:.12"/><path d="M30 230 H370 L352 248 H48 Z" style="fill:var(--s-text);opacity:.75"/>`,
  },
  workspace: {
    box: [480, 320],
    body: `${wash("g")}<rect width="480" height="320" style="fill:url(#g);opacity:.28"/><rect x="0" y="210" width="480" height="110" style="fill:var(--s-text);opacity:.14"/><g transform="rotate(-8 170 190)"><rect x="90" y="150" width="160" height="110" rx="6" style="fill:var(--s-card)"/><rect x="108" y="172" width="100" height="8" rx="4" style="fill:var(--s-muted);opacity:.6"/><rect x="108" y="190" width="120" height="8" rx="4" style="fill:var(--s-muted);opacity:.4"/><rect x="108" y="208" width="84" height="8" rx="4" style="fill:var(--s-muted);opacity:.4"/></g><rect x="280" y="120" width="130" height="86" rx="8" style="fill:var(--s-text);opacity:.85"/><rect x="290" y="130" width="110" height="66" rx="4" style="fill:var(--s-accent);opacity:.7"/><path d="M266 206 H424 L414 216 H276 Z" style="fill:var(--s-text);opacity:.85"/><circle cx="60" cy="214" r="22" style="fill:var(--s-card)"/><ellipse cx="400" cy="80" rx="16" ry="36" transform="rotate(-25 400 80)" style="fill:var(--s-accent);opacity:.55"/><ellipse cx="428" cy="84" rx="14" ry="32" transform="rotate(22 428 84)" style="fill:var(--s-accent);opacity:.4"/>`,
  },
  guide: {
    box: [300, 400],
    body: `${wash("g")}<rect width="300" height="400" style="fill:var(--soft);opacity:.6"/><g transform="rotate(-6 150 200)"><rect x="78" y="64" width="160" height="232" rx="6" style="fill:var(--s-text);opacity:.18"/><rect x="66" y="56" width="160" height="232" rx="6" style="fill:url(#g)"/><rect x="66" y="56" width="14" height="232" style="fill:#000;opacity:.12"/><rect x="96" y="96" width="104" height="14" rx="7" style="fill:#fff;opacity:.92"/><rect x="96" y="118" width="80" height="14" rx="7" style="fill:#fff;opacity:.92"/><rect x="96" y="146" width="96" height="7" rx="3.5" style="fill:#fff;opacity:.6"/><circle cx="196" cy="254" r="14" style="fill:#fff;opacity:.85"/></g>`,
  },
  team: {
    box: [640, 360],
    body: `${wash("g")}<rect width="640" height="360" style="fill:url(#g);opacity:.32"/><circle cx="520" cy="70" r="110" style="fill:var(--s-accent);opacity:.14"/>${PERSON(150, 300, 1.05, "var(--s-text)")}${PERSON(255, 290, 1.15, "var(--s-text)")}${PERSON(370, 296, 1.1, "var(--s-text)")}${PERSON(480, 304, 1, "var(--s-text)")}<rect width="640" height="360" style="fill:var(--s-card);opacity:.08"/>`,
  },
  video: {
    box: [640, 360],
    body: `${wash("g")}<rect width="640" height="360" style="fill:url(#g);opacity:.45"/><rect width="640" height="360" style="fill:var(--s-text);opacity:.16"/>${PERSON(230, 300, 1.6, "var(--s-text)")}<circle cx="320" cy="180" r="44" style="fill:#fff;opacity:.94"/><path d="M306 156 L346 180 L306 204 Z" style="fill:var(--s-accent)"/>`,
  },
};

let drawn = 0;

/** A sample picture: its photo where samples are served, else a drawing. */
export function sampleImage(
  kind: SiteSampleImage,
  className: string,
  label: string,
  sampleUrl?: (file: string) => string,
  /** The first thing on the page: fetched at once, not when scrolled to. */
  eager = false,
): Html {
  const photo = SAMPLE_PHOTOS[kind];
  if (photo && sampleUrl) {
    return html`<img
      class="${className}"
      src="${sampleUrl(photo)}"
      alt="${label}"
      ${eager ? raw('fetchpriority="high"') : raw('loading="lazy"')}
      decoding="async"
    />`;
  }
  const art = ART[kind].body ? ART[kind] : ART.portrait;
  // Ids inside one page must differ: each drawing has its own gradient.
  drawn = (drawn + 1) % 100000;
  const body = art.body
    .replaceAll('id="g"', `id="vp-g${drawn}"`)
    .replaceAll("url(#g)", `url(#vp-g${drawn})`);
  return html`<svg
    class="${className} vp-sample"
    viewBox="0 0 ${art.box[0]} ${art.box[1]}"
    preserveAspectRatio="xMidYMid slice"
    role="img"
    aria-label="${label}"
  >
    ${raw(body)}
  </svg>`;
}
