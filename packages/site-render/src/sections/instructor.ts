import { button } from "../context.ts";
import { html, lines } from "../html.ts";
import { frame, image, type SectionRenderer } from "./frame.ts";

/** Who teaches: photo, name, role, a short story and a few numbers. */
export const instructor: SectionRenderer<"instructor"> = {
  css: `
.vp-instructor .vp-wrap{display:grid;gap:clamp(22px,4vw,56px);align-items:center}
@media (min-width:860px){.vp-instructor--left .vp-wrap:has(> .vp-teacher-photo),.vp-instructor--right .vp-wrap:has(> .vp-teacher-photo){grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr)}.vp-instructor--right .vp-teacher-photo{order:2}}
.vp-instructor--card .vp-wrap{max-width:860px}
.vp-instructor--card .vp-teacher{display:grid;gap:clamp(18px,3vw,32px);padding:clamp(20px,4vw,40px)}
@media (min-width:720px){.vp-instructor--card .vp-teacher:has(> .vp-teacher-photo){grid-template-columns:200px 1fr;align-items:center}}
.vp-teacher-photo{width:100%;height:auto;aspect-ratio:1;object-fit:cover;border-radius:calc(var(--radius) + 6px);background:var(--s-card)}
.vp-teacher-role{color:var(--s-accent);font-weight:700;margin:6px 0 0}
.vp-teacher-bio{color:var(--s-muted);margin:14px 0 0}
.vp-teacher-stats{list-style:none;padding:0;margin:20px 0 0;display:flex;flex-wrap:wrap;gap:clamp(16px,3vw,32px)}
.vp-teacher-stats strong{display:block;font-family:var(--font-heading);font-size:1.6rem;line-height:1.1}
.vp-teacher-stats span{color:var(--s-muted);font-size:.9rem}
.vp-instructor .vp-actions{margin-top:22px}
`,
  render(section, context) {
    const { settings } = section;
    const photo = image(
      settings.photo,
      {
        className: "vp-teacher-photo",
        width: 600,
        height: 600,
      },
      context,
    );
    const action = button(settings.button, context);
    const words = html`<div>
      <h2 class="vp-h2">${settings.name}</h2>
      ${settings.role ? html`<p class="vp-teacher-role">${settings.role}</p>` : null}
      ${settings.bio ? html`<p class="vp-teacher-bio">${lines(settings.bio)}</p>` : null}
      ${
        settings.stats.length
          ? html`<ul class="vp-teacher-stats">
              ${settings.stats.map(
                (stat) =>
                  html`<li>
                    <strong>${stat.value}</strong><span>${stat.label}</span>
                  </li>`,
              )}
            </ul>`
          : null
      }
      ${action ? html`<div class="vp-actions">${action}</div>` : null}
    </div>`;
    return frame(
      section,
      settings,
      context,
      section.layout === "card"
        ? html`<div class="vp-teacher vp-card">${photo}${words}</div>`
        : html`${photo}${words}`,
      settings.name,
    );
  },
};
