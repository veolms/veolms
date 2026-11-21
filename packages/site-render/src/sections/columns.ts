import type { SiteSectionSettings } from "@veolms/contracts";
import { button, linkAttributes, resolveLink } from "../context.ts";
import { editorNote } from "../context.ts";
import { html, lines, type Html } from "../html.ts";
import { frame, header, image, type SectionRenderer } from "./frame.ts";
import type { SiteRenderContext } from "../context.ts";

type Element =
  SiteSectionSettings<"columns">["columns"][number]["elements"][number];

const RATIO: Record<Element["ratio"], [number, number]> = {
  auto: [1200, 800],
  "1:1": [1000, 1000],
  "4:3": [1200, 900],
  "16:9": [1280, 720],
};

function element(item: Element, context: SiteRenderContext): Html | null {
  switch (item.kind) {
    case "heading":
      return item.text
        ? html`<h3 class="vp-col-h vp-col-h--${item.size}">${item.text}</h3>`
        : null;
    case "text":
      return item.text
        ? html`<p class="vp-col-text">${lines(item.text)}</p>`
        : null;
    case "image": {
      const [width, height] = RATIO[item.ratio];
      return image(
        item.image,
        {
          className: `vp-col-img vp-col-img--${item.ratio.replace(":", "-")}`,
          width,
          height,
        },
        context,
      );
    }
    case "button": {
      const action = button(item.button, context);
      return action ? html`<div class="vp-actions">${action}</div>` : null;
    }
    case "list": {
      const points = item.text.split(/\r?\n/u).filter((line) => line.trim());
      return points.length
        ? html`<ul class="vp-col-list">
            ${points.map((point) => html`<li>${point.trim()}</li>`)}
          </ul>`
        : null;
    }
    case "video": {
      const href = item.url
        ? resolveLink({ kind: "url", href: item.url }, context)
        : null;
      if (!href) return null;
      const poster = image(
        item.image,
        {
          className: "vp-col-img vp-col-img--16-9",
          width: 1280,
          height: 720,
        },
        context,
      );
      return html`<a class="vp-col-video" ${linkAttributes(href)}
        >${poster ?? null}<span>${item.text || "Watch the video"}</span></a
      >`;
    }
    case "divider":
      return html`<hr class="vp-col-rule" />`;
    case "spacer":
      return html`<div class="vp-col-space vp-col-space--${item.size}"></div>`;
  }
}

/** Columns of simple pieces: headings, words, pictures, buttons and lists. */
export const columns: SectionRenderer<"columns"> = {
  css: `
.vp-cols{display:grid;gap:clamp(20px,4vw,48px);align-items:start}
@media (min-width:720px){
.vp-columns--equal .vp-cols{grid-template-columns:repeat(var(--n,2),minmax(0,1fr))}
.vp-columns--wide-left .vp-cols{grid-template-columns:2fr 1fr}
.vp-columns--wide-right .vp-cols{grid-template-columns:1fr 2fr}
.vp-columns--sidebar .vp-cols{grid-template-columns:3fr 1fr}
}
.vp-col{display:grid;gap:16px;align-content:start}
.vp-col-h{font-family:var(--font-heading);font-weight:var(--heading-weight);margin:0;line-height:1.2}
.vp-col-h--sm{font-size:calc(1.15rem*var(--hs))}
.vp-col-h--md{font-size:calc(1.5rem*var(--hs))}
.vp-col-h--lg{font-size:calc(clamp(1.7rem,3.4vw,2.3rem)*var(--hs))}
.vp-col-text{margin:0;color:var(--s-muted)}
.vp-col-img{width:100%;height:auto;border-radius:var(--radius);object-fit:cover;display:block}
.vp-col-img--1-1{aspect-ratio:1}.vp-col-img--4-3{aspect-ratio:4/3}.vp-col-img--16-9{aspect-ratio:16/9}
.vp-col-list{margin:0;padding-inline-start:1.2em;display:grid;gap:6px}
.vp-col-video{display:grid;gap:8px;color:var(--s-accent);font-weight:700;text-decoration:none}
.vp-col-rule{border:0;border-top:1px solid var(--s-border);margin:4px 0;width:100%}
.vp-col-space--sm{height:8px}.vp-col-space--md{height:24px}.vp-col-space--lg{height:48px}
`,
  render(section, context) {
    const { settings } = section;
    const filled = settings.columns.map((column) =>
      column.elements.flatMap((item) => {
        const drawn = element(item, context);
        return drawn ? [drawn] : [];
      }),
    );
    if (filled.every((column) => column.length === 0)) {
      const note = editorNote(context, "Add something to a column to show it.");
      return note ? frame(section, settings, context, note) : null;
    }
    return frame(
      section,
      settings,
      context,
      html`${header(settings.heading, settings.intro)}
        <div
          class="vp-cols"
          style="--n:${String(Math.max(1, settings.columns.length))}"
        >
          ${filled.map((column) => html`<div class="vp-col">${column}</div>`)}
        </div>`,
    );
  },
};
