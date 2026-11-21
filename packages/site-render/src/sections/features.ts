import { editorNote } from "../context.ts";
import { html } from "../html.ts";
import { frame, header, type SectionRenderer } from "./frame.ts";

export const features: SectionRenderer<"features"> = {
  css: `
.vp-feat-list{list-style:none;margin:0;padding:0;display:grid;gap:clamp(16px,3vw,28px)}
.vp-feat-mark{font-size:1.6rem;line-height:1;display:block;margin-bottom:12px}
.vp-feat-list h3{font-family:var(--font-heading);font-weight:var(--heading-weight);font-size:1.15rem;margin:0}
.vp-feat-list p{margin:8px 0 0;color:var(--s-muted)}
@media (min-width:700px){.vp-features--grid .vp-feat-list,.vp-features--cards .vp-feat-list{grid-template-columns:repeat(2,1fr)}}
@media (min-width:1000px){.vp-features--grid .vp-feat-list,.vp-features--cards .vp-feat-list{grid-template-columns:repeat(3,1fr)}}
.vp-features--cards .vp-feat-list li{padding:24px}
.vp-features--list .vp-feat-list{gap:0;max-width:760px}
.vp-features--list .vp-feat-list li{display:grid;grid-template-columns:auto 1fr;column-gap:16px;padding:20px 0;border-top:1px solid var(--s-border)}
.vp-features--list .vp-feat-mark{grid-row:span 2;margin:0}
.vp-features--bento .vp-feat-list{grid-template-columns:1fr}
@media (min-width:700px){.vp-features--bento .vp-feat-list{grid-template-columns:repeat(2,1fr)}}
@media (min-width:1000px){.vp-features--bento .vp-feat-list{grid-template-columns:repeat(4,1fr);grid-auto-rows:minmax(150px,auto)}.vp-features--bento .vp-feat-list li:nth-child(6n+1){grid-column:span 2;grid-row:span 2}.vp-features--bento .vp-feat-list li:nth-child(6n+4){grid-column:span 2}}
.vp-features--bento .vp-feat-list li{padding:clamp(20px,3vw,30px);display:flex;flex-direction:column;justify-content:flex-end}
.vp-features--bento .vp-feat-list li:nth-child(6n+1){background:linear-gradient(160deg,color-mix(in srgb,var(--s-accent) 18%,var(--s-card)),var(--s-card))}
.vp-features--bento .vp-feat-list li:nth-child(6n+1) h3{font-size:1.5rem}
.vp-features--steps .vp-feat-list{counter-reset:vp-step;max-width:760px;gap:0}
.vp-features--steps .vp-feat-list li{counter-increment:vp-step;position:relative;padding:0 0 32px 72px}
.vp-features--steps .vp-feat-list li::before{content:counter(vp-step);position:absolute;left:0;top:-4px;width:48px;height:48px;display:grid;place-items:center;border-radius:50%;background:var(--accent);color:var(--on-accent);font-weight:800;font-size:1.1rem}
.vp-features--steps .vp-feat-list li:not(:last-child)::after{content:"";position:absolute;left:23px;top:52px;bottom:4px;width:2px;background:var(--s-border)}
.vp-features--steps .vp-feat-mark,.vp-features--checklist .vp-feat-mark{display:none}
.vp-features--checklist .vp-feat-list{gap:16px 32px}
@media (min-width:700px){.vp-features--checklist .vp-feat-list{grid-template-columns:repeat(2,1fr)}}
.vp-features--checklist .vp-feat-list li{position:relative;padding-left:40px}
.vp-features--checklist .vp-feat-list li::before{content:"";position:absolute;left:0;top:2px;width:26px;height:26px;border-radius:50%;background:color-mix(in srgb,var(--s-accent) 16%,transparent)}
.vp-features--checklist .vp-feat-list li::after{content:"";position:absolute;left:5px;top:7px;width:16px;height:16px;background:var(--s-accent);-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='M5 10.5l3.2 3.2L15 7' fill='none' stroke='%23000' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/16px no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath d='M5 10.5l3.2 3.2L15 7' fill='none' stroke='%23000' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/16px no-repeat}
.vp-features--checklist .vp-feat-list h3{font-size:1.05rem}
.vp-features--stack .vp-feat-list{gap:18px;counter-reset:vp-step}
.vp-features--stack .vp-feat-list li{counter-increment:vp-step;position:sticky;top:calc(76px + var(--k,0)*16px);display:grid;align-content:space-between;gap:28px;min-height:min(56vh,420px);padding:clamp(24px,4.5vw,52px);border-radius:calc(var(--radius) + 10px)}
.vp-features--stack .vp-feat-list li:nth-child(2){--k:1}.vp-features--stack .vp-feat-list li:nth-child(3){--k:2}.vp-features--stack .vp-feat-list li:nth-child(4){--k:3}.vp-features--stack .vp-feat-list li:nth-child(n+5){--k:4}
.vp-features--stack .vp-feat-list li::before{content:counter(vp-step,decimal-leading-zero);font-family:var(--font-heading);font-weight:var(--heading-weight);font-size:calc(clamp(3rem,9vw,6.5rem)*var(--hs));line-height:.9;letter-spacing:-.05em}
.vp-features--stack .vp-feat-list li:nth-child(3n+2){--s-card:var(--accent);--s-text:var(--on-accent);--s-muted:color-mix(in srgb,var(--on-accent) 82%,var(--accent));--s-border:transparent;color:var(--on-accent)}
.vp-features--stack .vp-feat-list li:nth-child(3n){--s-card:var(--inverse-bg);--s-text:var(--inverse-text);--s-muted:var(--inverse-muted);--s-border:transparent;color:var(--inverse-text)}
.vp-features--stack .vp-feat-mark{display:none}
.vp-features--stack .vp-feat-list h3{font-size:calc(clamp(1.5rem,3.4vw,2.5rem)*var(--hs));line-height:1.05;max-width:20ch;letter-spacing:var(--heading-tracking)}
.vp-features--stack .vp-feat-list p{font-size:1.08rem;max-width:40rem;color:var(--s-muted)}
.vp-features--index .vp-feat-list{gap:0;counter-reset:vp-step;border-bottom:1px solid var(--s-border)}
.vp-features--index .vp-feat-list li{counter-increment:vp-step;display:grid;grid-template-columns:3rem minmax(0,1fr);gap:6px 16px;padding:clamp(18px,3vw,28px) 0;border-top:1px solid var(--s-border)}
.vp-features--index .vp-feat-list li::before{content:counter(vp-step,decimal-leading-zero);font:500 .85rem/1 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;color:var(--s-muted);padding-top:.9em}
.vp-features--index .vp-feat-mark{display:none}
.vp-features--index .vp-feat-list h3{font-size:calc(clamp(1.5rem,3.4vw,2.6rem)*var(--hs));line-height:1.02;letter-spacing:var(--heading-tracking);color:color-mix(in srgb,var(--s-text) 42%,transparent);transition:color .25s}
.vp-features--index .vp-feat-list li:hover h3{color:var(--s-text)}
.vp-features--index .vp-feat-list p{grid-column:2;margin:0}
@media (min-width:900px){.vp-features--index .vp-feat-list li{grid-template-columns:4rem minmax(0,1.5fr) minmax(0,1fr);align-items:center}.vp-features--index .vp-feat-list p{grid-column:3}}
`,
  render(section, context) {
    const { settings } = section;
    if (settings.items.length === 0) {
      const note = editorNote(context, "Add a point to show this section.");
      return note ? frame(section, settings, context, note) : null;
    }
    const items = settings.items.map(
      (item) =>
        html`<li
          class="${section.layout === "cards" || section.layout === "bento" || section.layout === "stack" ? "vp-card" : ""}"
        >
          ${item.mark ? html`<span class="vp-feat-mark" aria-hidden="true">${item.mark}</span>` : null}
          <h3>${item.title}</h3>
          ${item.text ? html`<p>${item.text}</p>` : null}
        </li>`,
    );
    return frame(
      section,
      settings,
      context,
      html`${header(settings.heading, settings.intro)}
        <ul class="vp-feat-list">
          ${items}
        </ul>`,
    );
  },
};
