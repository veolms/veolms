import { editorNote } from "../context.ts";
import { html } from "../html.ts";
import { frame, header, type SectionRenderer } from "./frame.ts";

/**
 * Big numbers: students, rating, lessons. A value that starts with a number
 * counts up when it comes into view (the motion script reads `data-count`).
 */
export const stats: SectionRenderer<"stats"> = {
  css: `
.vp-stat-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,1fr);gap:clamp(16px,3vw,28px)}
@media (min-width:860px){.vp-stat-list{grid-template-columns:repeat(var(--n,4),1fr)}}
.vp-stat-value{display:block;font-family:var(--font-heading);font-weight:var(--heading-weight);letter-spacing:var(--heading-tracking);font-size:calc(clamp(1.75rem,3.6vw,2.6rem)*var(--hs));line-height:1.05;color:var(--s-accent);font-variant-numeric:tabular-nums}
.vp-stat-label{display:block;margin-top:8px;color:var(--s-muted);font-weight:600}
.vp-stats--inline .vp-stat{text-align:center}
.vp-stats--cards .vp-stat{padding:clamp(18px,3vw,28px)}
.vp-stats--band .vp-stat-list{gap:0}
.vp-stats--band .vp-stat{text-align:center;padding:12px 16px}
@media (min-width:860px){.vp-stats--band .vp-stat+.vp-stat{border-left:1px solid var(--s-border)}}
.vp-stats--strip .vp-stat-list{gap:0;border-block:1px solid var(--s-border)}
.vp-stats--strip .vp-stat{padding:clamp(20px,3vw,30px) clamp(12px,2vw,24px)}
.vp-stats--strip .vp-stat:nth-child(even){border-left:1px solid var(--s-border)}
.vp-stats--strip .vp-stat:nth-child(n+3){border-top:1px solid var(--s-border)}
@media (min-width:860px){.vp-stats--strip .vp-stat:nth-child(n){border-top:0;border-left:1px solid var(--s-border)}.vp-stats--strip .vp-stat:first-child{border-left:0;padding-left:0}}
.vp-stats--strip .vp-stat-value{color:var(--s-text);font-size:calc(clamp(2.4rem,5.6vw,4.4rem)*var(--hs));letter-spacing:-.045em;line-height:1}
.vp-stats--strip .vp-stat-label{margin-top:12px;font:500 .78rem/1.4 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;letter-spacing:.06em;text-transform:uppercase}
.vp-stats--stairs .vp-stat-list{display:grid;grid-template-columns:1fr;justify-items:end;gap:8px}
@media (min-width:860px){.vp-stats--stairs .vp-stat-list{grid-template-columns:1fr}}
.vp-stats--stairs .vp-stat{width:var(--w,100%);min-height:clamp(70px,9vw,100px);display:flex;align-items:center;gap:clamp(14px,2.6vw,30px);padding:12px clamp(20px,3.4vw,44px);border-radius:999px 0 0 999px;margin-right:calc(-1*clamp(16px,4vw,32px));background:var(--c);color:#161616;--s-muted:#3b3b3b}
.vp-stats--stairs .vp-stat:nth-child(4n+1){--w:58%;--c:var(--pop1,color-mix(in srgb,var(--accent) 16%,#fff))}
.vp-stats--stairs .vp-stat:nth-child(4n+2){--w:72%;--c:var(--pop2,color-mix(in srgb,var(--accent) 30%,#fff))}
.vp-stats--stairs .vp-stat:nth-child(4n+3){--w:86%;--c:var(--pop3,color-mix(in srgb,var(--accent) 46%,#fff))}
.vp-stats--stairs .vp-stat:nth-child(4n){--w:100%;--c:var(--accent);color:var(--on-accent);--s-muted:color-mix(in srgb,var(--on-accent) 82%,var(--accent))}
@media (max-width:640px){.vp-stats--stairs .vp-stat:nth-child(n){--w:100%}}
.vp-stats--stairs .vp-stat-value{color:inherit;font-size:calc(clamp(2rem,4.8vw,3.6rem)*var(--hs));flex:none}
.vp-stats--stairs .vp-stat-label{margin:0;color:var(--s-muted);text-transform:uppercase;letter-spacing:.06em;font-size:.82rem}
`,
  render(section, context) {
    const { settings } = section;
    if (settings.items.length === 0) {
      const note = editorNote(context, "Add a number to show this section.");
      return note ? frame(section, settings, context, note) : null;
    }
    const cards = section.layout === "cards";
    const items = settings.items.map(
      (item) =>
        html`<li class="vp-stat${cards ? " vp-card" : ""}">
          <span class="vp-stat-value" data-count>${item.value}</span>
          <span class="vp-stat-label">${item.label}</span>
        </li>`,
    );
    return frame(
      section,
      settings,
      context,
      html`${header(settings.heading, settings.intro)}
        <ul class="vp-stat-list" style="--n:${String(settings.items.length)}">
          ${items}
        </ul>`,
    );
  },
};
