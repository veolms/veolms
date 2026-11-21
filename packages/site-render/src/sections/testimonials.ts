import { editorNote } from "../context.ts";
import { html, lines } from "../html.ts";
import { frame, header, type SectionRenderer } from "./frame.ts";

/** One or two letters for a quote's round avatar. */
function initials(name: string): string {
  const parts = name.trim().split(/s+/u);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")
  ).toUpperCase();
}

export const testimonials: SectionRenderer<"testimonials"> = {
  css: `
.vp-quotes{list-style:none;margin:0;padding:0;display:grid;gap:20px}
.vp-quote{margin:0;padding:24px;display:flex;flex-direction:column;gap:16px}
.vp-quote blockquote{margin:0;font-size:1.02rem}
.vp-quote figcaption{color:var(--s-muted);font-size:.92rem;display:flex;align-items:center;gap:12px}
.vp-quote-avatar{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:color-mix(in srgb,var(--s-accent) 18%,var(--s-card));color:var(--s-accent);font-weight:700;font-size:.9rem;letter-spacing:.02em}
.vp-quote figcaption strong{color:var(--s-text);display:block}
@media (min-width:760px){.vp-testimonials--grid .vp-quotes{grid-template-columns:repeat(2,1fr)}}
@media (min-width:1080px){.vp-testimonials--grid .vp-quotes{grid-template-columns:repeat(3,1fr)}}
.vp-site .vp-testimonials--spotlight .vp-quotes>li:first-child .vp-quote{background:none;border:0;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;transform:none;padding:0 0 12px;text-align:center;align-items:center}
.vp-testimonials--spotlight .vp-quotes>li:first-child blockquote{font-family:var(--font-heading);font-size:clamp(1.3rem,3.4vw,2rem);line-height:1.35;max-width:46rem;text-wrap:balance}
@media (min-width:760px){.vp-testimonials--spotlight .vp-quotes{grid-template-columns:repeat(2,1fr)}.vp-testimonials--spotlight .vp-quotes>li:first-child{grid-column:1/-1}}
.vp-testimonials--wall .vp-quotes{display:block;columns:1;column-gap:20px}
@media (min-width:700px){.vp-testimonials--wall .vp-quotes{columns:2}}
@media (min-width:1040px){.vp-testimonials--wall .vp-quotes{columns:3}}
.vp-testimonials--wall .vp-quotes>li{break-inside:avoid;margin-bottom:20px}
.vp-testimonials--marquee .vp-wrap{max-width:none;padding-inline:0}
.vp-testimonials--marquee .vp-head{max-width:var(--width);margin-inline:auto;padding-inline:clamp(16px,4vw,32px)}
.vp-quote-marquee{overflow:hidden;-webkit-mask-image:linear-gradient(90deg,transparent,#000 8%,#000 92%,transparent);mask-image:linear-gradient(90deg,transparent,#000 8%,#000 92%,transparent)}
.vp-quote-track{display:flex;width:max-content;animation:vp-quotes-glide 48s linear infinite}
.vp-quote-marquee:hover .vp-quote-track{animation-play-state:paused}
.vp-quote-track .vp-quotes{display:flex;gap:20px;padding-right:20px}
.vp-quote-track .vp-quotes>li{width:min(360px,80vw);flex:none}
@keyframes vp-quotes-glide{to{transform:translateX(-50%)}}
`,
  render(section, context) {
    const { settings } = section;
    // Unconfirmed words: shown in the editor (marked as samples), never live.
    const unconfirmed =
      !settings.confirmedReal && settings.items.length > 0
        ? editorNote(
            context,
            "Sample words. Visitors see this once you replace them with real students' words and confirm.",
          )
        : null;
    const showSamples = context.mode === "template";
    if (
      settings.items.length === 0 ||
      (!settings.confirmedReal && !unconfirmed && !showSamples)
    ) {
      const note = editorNote(
        context,
        "Add a student's words to show this section.",
      );
      return note
        ? frame(
            section,
            settings,
            context,
            html`${header(settings.heading)}${note}`,
          )
        : null;
    }
    const items = settings.items.map(
      (item) =>
        html`<li>
          <figure class="vp-quote vp-card">
            <blockquote>${lines(item.quote)}</blockquote>
            <figcaption>
              <span class="vp-quote-avatar" aria-hidden="true"
                >${initials(item.name)}</span
              ><span><strong>${item.name}</strong>${item.detail}</span>
            </figcaption>
          </figure>
        </li>`,
    );
    return frame(
      section,
      settings,
      context,
      section.layout === "marquee"
        ? html`${header(settings.heading)}${unconfirmed}
            <div class="vp-quote-marquee">
              <div class="vp-quote-track">
                <ul class="vp-quotes">
                  ${items}
                </ul>
                <ul class="vp-quotes" aria-hidden="true">
                  ${items}
                </ul>
              </div>
            </div>`
        : html`${header(settings.heading)}${unconfirmed}
            <ul class="vp-quotes">
              ${items}
            </ul>`,
    );
  },
};
