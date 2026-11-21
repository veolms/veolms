import { editorNote } from "../context.ts";
import { html, lines } from "../html.ts";
import { frame, header, type SectionRenderer } from "./frame.ts";

/** Questions open and close with `<details>`: no script on the page. */
export const faq: SectionRenderer<"faq"> = {
  css: `
.vp-faq .vp-faq-list{max-width:820px}
.vp-faq details{border-bottom:1px solid var(--s-border)}
.vp-faq summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;gap:16px;padding:18px 0;font-weight:600;font-size:1.05rem}
.vp-faq summary::-webkit-details-marker{display:none}
.vp-faq summary::after{content:"+";font-size:1.4rem;line-height:1;color:var(--s-muted)}
.vp-faq details[open] summary::after{content:"\\2212"}
.vp-faq summary:focus-visible{outline:3px solid var(--s-accent);outline-offset:2px}
.vp-faq .vp-answer{margin:0 0 18px;color:var(--s-muted)}
.vp-faq-cols{display:grid;gap:28px}
.vp-faq-cols h3{font-size:1.05rem;margin:0 0 8px}
.vp-faq-cols p{margin:0;color:var(--s-muted)}
@media (min-width:760px){.vp-faq-cols{grid-template-columns:repeat(2,1fr);column-gap:48px}}
@media (min-width:860px){.vp-faq--split .vp-wrap{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:clamp(32px,6vw,80px);align-items:start}.vp-faq--split .vp-head{position:sticky;top:96px;margin:0}}
.vp-faq--split .vp-h2{font-size:calc(clamp(2rem,4.4vw,3.8rem)*var(--hs));line-height:1}
.vp-faq--split .vp-faq-list{max-width:none;border-top:1px solid var(--s-border)}
.vp-faq--split summary{padding:22px 0;font-size:1.12rem}
.vp-faq--split summary::after{content:"+";flex:none;width:34px;height:34px;display:grid;place-items:center;border:1px solid var(--s-border);border-radius:min(var(--radius),8px);color:var(--s-text);font-size:1.25rem;transition:rotate .25s var(--ease)}
.vp-faq--split details[open] summary::after{content:"+";rotate:45deg}
.vp-faq--chat .vp-head{margin-inline:auto;text-align:center}
.vp-faq--chat .vp-faq-list{margin-inline:auto;max-width:720px;display:grid;gap:14px}
.vp-faq--chat details{border:0}
.vp-faq--chat summary{margin-left:auto;width:fit-content;max-width:82%;padding:12px 18px;border-radius:20px 20px 6px 20px;background:var(--accent);color:var(--on-accent);font-weight:700}
.vp-faq--chat summary::after{content:"";display:none}
.vp-faq--chat .vp-chat-answer{display:flex;gap:10px;align-items:flex-end;margin-top:10px}
.vp-faq--chat .vp-chat-who{flex:none;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:var(--s-text);color:var(--s-bg);font-weight:800;font-size:.85rem}
.vp-faq--chat .vp-answer{margin:0;max-width:82%;padding:12px 18px;border-radius:20px 20px 20px 6px;background:var(--s-card);border:1px solid var(--s-border);color:var(--s-text)}
`,
  render(section, context) {
    const { settings } = section;
    if (settings.items.length === 0) {
      const note = editorNote(context, "Add a question to show this section.");
      return note
        ? frame(
            section,
            settings,
            context,
            html`${header(settings.heading)}${note}`,
          )
        : null;
    }
    const body =
      section.layout === "columns"
        ? html`<div class="vp-faq-cols">
            ${settings.items.map(
              (item) =>
                html`<div>
                  <h3>${item.question}</h3>
                  <p>${lines(item.answer)}</p>
                </div>`,
            )}
          </div>`
        : section.layout === "chat"
          ? html`<div class="vp-faq-list">
              ${settings.items.map(
                (item, index) =>
                  html`<details ${index === 0 ? html` open` : null}>
                    <summary>${item.question}</summary>
                    <div class="vp-chat-answer">
                      <span class="vp-chat-who" aria-hidden="true"
                        >${Array.from(context.academyName.trim())[0] ?? "?"}</span
                      >
                      <p class="vp-answer">${lines(item.answer)}</p>
                    </div>
                  </details>`,
              )}
            </div>`
          : html`<div class="vp-faq-list">
              ${settings.items.map(
                (item) =>
                  html`<details>
                    <summary>${item.question}</summary>
                    <p class="vp-answer">${lines(item.answer)}</p>
                  </details>`,
              )}
            </div>`;
    return frame(
      section,
      settings,
      context,
      html`${header(settings.heading)}${body}`,
    );
  },
};
