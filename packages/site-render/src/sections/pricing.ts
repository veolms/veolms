import { button, editorNote } from "../context.ts";
import { html } from "../html.ts";
import { frame, header, type SectionRenderer } from "./frame.ts";

const CHECK = html`<svg
  viewBox="0 0 20 20"
  width="18"
  height="18"
  aria-hidden="true"
>
  <path
    d="M5 10.5l3.2 3.2L15 7"
    fill="none"
    stroke="currentColor"
    stroke-width="2.2"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>`;

/** "Item — ₹999" or "Item | ₹999": a line with its value at the right. */
function receiptLine(line: string) {
  const at = Math.max(line.lastIndexOf(" — "), line.lastIndexOf(" | "));
  if (at <= 0) {
    return html`<li class="vp-receipt-plain">${CHECK}<span>${line}</span></li>`;
  }
  return html`<li>
    <span>${line.slice(0, at)}</span><span>${line.slice(at + 3)}</span>
  </li>`;
}

/** One offer drawn as a receipt: what is included, the value, the price. */
function receipt(
  section: Parameters<SectionRenderer<"pricing">["render"]>[0],
  context: Parameters<SectionRenderer<"pricing">["render"]>[1],
) {
  const { settings } = section;
  const plan =
    settings.plans.find((candidate) => candidate.highlight) ??
    settings.plans[0];
  if (!plan) {
    const note = editorNote(context, "Add a plan to show this section.");
    return note ? frame(section, settings, context, note) : null;
  }
  const lines = plan.features
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  return frame(
    section,
    settings,
    context,
    html`${header(settings.heading, settings.intro)}
      <div class="vp-receipt vp-card">
        <p class="vp-receipt-head">
          <span>${context.academyName}</span
          >${plan.badge ? html`<span>${plan.badge}</span>` : null}
        </p>
        <h3 class="vp-receipt-name">${plan.name}</h3>
        ${
          lines.length
            ? html`<ul class="vp-receipt-lines">
                ${lines.map(receiptLine)}
              </ul>`
            : null
        }
        ${plan.compareAt ? html`<p class="vp-receipt-total"><span>Total value</span><s>${plan.compareAt}</s></p>` : null}
        <p class="vp-receipt-now">
          <b>${plan.price}</b
          >${plan.period ? html`<span>${plan.period}</span>` : null}
        </p>
        ${button(plan.button, context, "primary")}
      </div>
      ${settings.note ? html`<p class="vp-plans-note">${settings.note}</p>` : null}`,
  );
}

/**
 * Plans side by side (one drawn bigger, with its badge) or a single offer,
 * each with its price, what it includes and a button.
 */
export const pricing: SectionRenderer<"pricing"> = {
  css: `
.vp-pricing .vp-head{margin-inline:auto;text-align:center}
.vp-plans{list-style:none;margin:0 auto;padding:0;display:grid;gap:clamp(16px,3vw,24px);max-width:1040px;align-items:stretch}
@media (min-width:760px){.vp-plans{grid-template-columns:repeat(var(--n,2),minmax(0,1fr))}}
.vp-plan{position:relative;display:flex;flex-direction:column;gap:18px;padding:clamp(22px,4vw,34px)}
.vp-plan--highlight{border:2px solid var(--s-accent)!important}
.vp-plan-badge{position:absolute;top:-13px;left:50%;transform:translateX(-50%);background:var(--accent);color:var(--on-accent);font-size:.78rem;font-weight:800;padding:5px 12px;border-radius:999px;white-space:nowrap}
.vp-plan-name{margin:0;font-family:var(--font-heading);font-weight:var(--heading-weight);font-size:1.2rem}
.vp-plan-price{margin:0;display:flex;align-items:baseline;flex-wrap:wrap;gap:8px}
.vp-plan-price b{font-family:var(--font-heading);font-size:calc(clamp(2.1rem,5vw,2.8rem)*var(--hs));font-weight:var(--heading-weight);letter-spacing:var(--heading-tracking);line-height:1}
.vp-plan-price s{color:var(--s-muted);font-size:1.05rem}
.vp-plan-price span{color:var(--s-muted);font-size:.92rem}
.vp-plan-features{list-style:none;margin:0;padding:0;display:grid;gap:10px;flex:1}
.vp-plan-features li{display:flex;gap:10px;align-items:flex-start}
.vp-plan-features svg{flex:none;color:var(--s-accent);margin-top:3px}
.vp-plan .vp-btn{width:100%}
.vp-plans-note{text-align:center;color:var(--s-muted);margin:clamp(18px,3vw,28px) 0 0;font-size:.95rem}
.vp-pricing--single .vp-plans{max-width:640px}
@media (min-width:760px){.vp-pricing--single .vp-plans{grid-template-columns:1fr}.vp-pricing--single .vp-plan-features{grid-template-columns:1fr 1fr}}
.vp-pricing--lifted .vp-plans{align-items:center}
.vp-pricing--lifted .vp-plan-price b{font-size:calc(clamp(2.6rem,6vw,3.9rem)*var(--hs));letter-spacing:-.045em}
.vp-pricing--lifted .vp-plan--highlight{border:0!important;background:var(--inverse-bg);color:var(--inverse-text);--s-text:var(--inverse-text);--s-muted:var(--inverse-muted);--s-accent:var(--inverse-text);--s-border:color-mix(in srgb,var(--inverse-text) 22%,var(--inverse-bg));box-shadow:0 34px 70px -28px rgb(0 0 0/.45)}
@media (min-width:760px){.vp-pricing--lifted .vp-plan--highlight{padding-block:calc(clamp(22px,4vw,34px) + 22px)}}
@media (max-width:759px){.vp-pricing--lifted .vp-plan--highlight{order:-1}}
.vp-receipt{position:relative;max-width:540px;margin:0 auto;padding:clamp(24px,4vw,36px);background:var(--s-card);color:var(--s-text);border-radius:var(--radius) var(--radius) 0 0;box-shadow:var(--shadow)}
.vp-receipt::after{content:"";position:absolute;left:0;right:0;top:100%;height:12px;background:linear-gradient(-45deg,transparent 8px,var(--s-card) 0) 0 0/16px 12px repeat-x,linear-gradient(45deg,transparent 8px,var(--s-card) 0) 0 0/16px 12px repeat-x}
.vp-receipt-head{display:flex;justify-content:space-between;gap:12px;font:600 .78rem/1.3 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--s-muted);padding-bottom:14px;border-bottom:1.5px dashed var(--s-border)}
.vp-receipt-name{margin:18px 0 12px;font-family:var(--font-heading);font-weight:var(--heading-weight);font-size:calc(1.5rem*var(--hs));line-height:1.15}
.vp-receipt-lines{list-style:none;margin:0;padding:0;display:grid;gap:10px;font:.95rem/1.45 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace}
.vp-receipt-lines li{display:flex;gap:8px;align-items:baseline}
.vp-receipt-lines li::after{content:"";order:1;flex:1;min-width:16px;border-bottom:1.5px dotted var(--s-border);translate:0 -4px}
.vp-receipt-lines li span:last-child{order:2;white-space:nowrap}
.vp-receipt-lines li.vp-receipt-plain::after{display:none}
.vp-receipt-total{margin:18px 0 0;padding-top:16px;border-top:1.5px dashed var(--s-border);display:flex;justify-content:space-between;align-items:baseline;gap:12px;color:var(--s-muted);font:.9rem ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace}
.vp-receipt-now{margin:10px 0 0;display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}
.vp-receipt-now b{font-family:var(--font-heading);font-weight:800;font-size:calc(clamp(2.8rem,7vw,4.2rem)*var(--hs));letter-spacing:-.045em;line-height:1}
.vp-receipt-now span{color:var(--s-muted)}
.vp-receipt .vp-btn{width:100%;margin-top:22px}
.vp-pricing--receipt .vp-plans-note{margin-top:34px}
`,
  render(section, context) {
    const { settings } = section;
    if (section.layout === "receipt") return receipt(section, context);
    const plans =
      section.layout === "single" ? settings.plans.slice(0, 1) : settings.plans;
    if (plans.length === 0) {
      const note = editorNote(context, "Add a plan to show this section.");
      return note ? frame(section, settings, context, note) : null;
    }
    const items = plans.map((plan) => {
      const features = plan.features
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean);
      return html`<li
        class="vp-plan vp-card${plan.highlight ? " vp-plan--highlight" : ""}"
      >
        ${plan.highlight && plan.badge ? html`<span class="vp-plan-badge">${plan.badge}</span>` : null}
        <h3 class="vp-plan-name">${plan.name}</h3>
        <p class="vp-plan-price">
          <b>${plan.price}</b
          >${plan.compareAt ? html`<s>${plan.compareAt}</s>` : null}${plan.period ? html`<span>${plan.period}</span>` : null}
        </p>
        ${
          features.length
            ? html`<ul class="vp-plan-features">
                ${features.map((line) => html`<li>${CHECK}<span>${line}</span></li>`)}
              </ul>`
            : null
        }
        ${button(plan.button, context, plan.highlight ? "primary" : "secondary")}
      </li>`;
    });
    return frame(
      section,
      settings,
      context,
      html`${header(settings.heading, settings.intro)}
        <ul class="vp-plans" style="--n:${String(Math.min(plans.length, 3))}">
          ${items}
        </ul>
        ${settings.note ? html`<p class="vp-plans-note">${settings.note}</p>` : null}`,
    );
  },
};
