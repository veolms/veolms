import { button } from "../context.ts";
import { accented, html } from "../html.ts";
import { frame, image, type SectionRenderer } from "./frame.ts";

/**
 * The first thing visitors see. Besides the four plain designs there are
 * five art-directed ones (builder-visual-design-research.md, patterns 1-6):
 * "editorial" (a big serif headline, the photo standing in a lower band),
 * "spotlight" (dark glow, a framed screenshot), "poster" (a full-bleed
 * photo), "wordmark" (one giant word behind the person) and "chips" (an
 * arched portrait with proof lines floating round it).
 */
export const hero: SectionRenderer<"hero"> = {
  css: `
.vp-hero .vp-wrap{display:grid;gap:clamp(24px,5vw,56px);align-items:center}
.vp-hero h1{font-family:var(--font-heading);font-weight:var(--heading-weight);letter-spacing:var(--heading-tracking);font-size:calc(clamp(2rem,6vw,3.6rem)*var(--hs));line-height:1.08;margin:0;text-wrap:balance}
.vp-hero .vp-sub{font-size:clamp(1.05rem,2.4vw,1.25rem);color:var(--s-muted);margin:16px 0 0;max-width:42rem}
.vp-hero .vp-actions{margin-top:28px}
.vp-hero-img{width:100%;height:auto;border-radius:var(--radius);object-fit:cover;aspect-ratio:4/3;background:var(--s-card)}
.vp-hero-badges{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap}
.vp-hero--centered .vp-wrap{text-align:center;justify-items:center}
.vp-hero--centered .vp-sub{margin-inline:auto}
.vp-hero--centered .vp-actions{justify-content:center}
.vp-hero--centered .vp-hero-img{max-width:960px;aspect-ratio:16/9}
@media (min-width:860px){.vp-hero--split .vp-wrap{grid-template-columns:1.1fr 1fr}}
.vp-hero--banner h1{font-size:calc(clamp(2.4rem,8vw,5.2rem)*var(--hs))}
.vp-hero--banner .vp-hero-img{aspect-ratio:21/9}
.vp-hero--gradient{background:radial-gradient(55% 70% at 18% 8%,color-mix(in srgb,var(--s-accent) 26%,transparent),transparent 70%),radial-gradient(45% 60% at 88% 18%,color-mix(in srgb,var(--s-accent) 16%,transparent),transparent 70%),radial-gradient(60% 60% at 50% 110%,color-mix(in srgb,var(--s-accent) 12%,transparent),transparent 70%),var(--s-bg)}
.vp-hero--gradient .vp-wrap{text-align:center;justify-items:center}
.vp-hero--gradient h1{font-size:calc(clamp(2.4rem,7vw,4.6rem)*var(--hs));max-width:16ch}
.vp-hero--gradient .vp-sub{margin-inline:auto}
.vp-hero--gradient .vp-actions{justify-content:center}
.vp-hero--gradient .vp-hero-img{max-width:1000px;aspect-ratio:16/9;box-shadow:0 40px 90px -40px color-mix(in srgb,var(--s-accent) 55%,#000)}
.vp-hero--editorial{background-image:var(--grain,linear-gradient(#0000,#0000)),linear-gradient(var(--s-bg) 0 calc(100% - clamp(96px,15vw,190px)),color-mix(in srgb,var(--s-accent) 10%,var(--s-bg)) 0);background-size:180px,100% 100%}
.vp-hero--editorial .vp-wrap{align-items:end}
.vp-hero--editorial h1{font-size:calc(clamp(2.6rem,5.6vw,5.4rem)*var(--hs));line-height:1;max-width:16ch}
.vp-hero--editorial .vp-hero-text{padding-bottom:clamp(8px,4vw,56px)}
.vp-hero--editorial .vp-hero-fig{margin:0;justify-self:end;width:min(100%,470px)}
.vp-hero--editorial .vp-hero-img{aspect-ratio:4/5}
.vp-hero--editorial .vp-hero-badges{margin-top:clamp(28px,4vw,44px);border-top:1px solid var(--s-border);padding-top:14px;gap:6px 0;color:var(--s-muted);font-size:.92rem}
.vp-hero--editorial .vp-hero-badges li+li::before{content:"\\00b7";margin-inline:12px;color:var(--s-accent)}
@media (min-width:900px){.vp-hero--editorial .vp-wrap{grid-template-columns:minmax(0,1.45fr) minmax(0,1fr)}}
.vp-hero--spotlight{isolation:isolate}
.vp-hero-glow{position:absolute;z-index:-1;left:50%;top:-34%;width:min(1100px,150vw);aspect-ratio:1;translate:-50% 0;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--s-accent) 34%,transparent),transparent);pointer-events:none}
.vp-hero--spotlight .vp-wrap{text-align:center;justify-items:center}
.vp-hero--spotlight h1{font-size:calc(clamp(2.6rem,7.2vw,5.6rem)*var(--hs));line-height:1;max-width:15ch}
.vp-hero--spotlight .vp-sub{margin-inline:auto}
.vp-hero--spotlight .vp-actions{justify-content:center}
.vp-hero--spotlight .vp-btn--primary{box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 60%,#fff),0 12px 36px -8px var(--accent)}
.vp-hero-proof{gap:8px 22px;margin-top:22px;color:var(--s-muted);font-size:.92rem}
.vp-hero-proof li::before{content:"\\2713";margin-right:8px;color:var(--s-accent);font-weight:700}
:is(.vp-hero--spotlight,.vp-hero--centered,.vp-hero--gradient) .vp-hero-proof{justify-content:center}
.vp-hero-frame{width:min(100%,1040px);padding:clamp(6px,1vw,10px);border-radius:calc(var(--radius) + 10px);background:color-mix(in srgb,var(--s-text) 5%,transparent);border:1px solid color-mix(in srgb,var(--s-text) 13%,transparent);box-shadow:inset 0 1px 0 color-mix(in srgb,var(--s-text) 12%,transparent),0 50px 120px -50px color-mix(in srgb,var(--s-accent) 75%,transparent)}
.vp-hero-frame .vp-hero-img{aspect-ratio:16/9;display:block}
.vp-hero--poster{--s-bg:#141414;--s-text:#fff;--s-muted:rgb(255 255 255/.86);--s-border:rgb(255 255 255/.3);--s-accent:#fff;--s-card:rgb(255 255 255/.12);color:#fff;background:var(--inverse-bg)}
.vp-hero--poster .vp-wrap{min-height:min(88svh,860px);align-content:end;align-items:end;gap:28px}
.vp-hero--poster .vp-wrap>:not(.vp-hero-bg){position:relative;z-index:1}
.vp-hero-bg{position:absolute;inset:0;z-index:0}
.vp-hero-bg .vp-hero-img{width:100%;height:100%;aspect-ratio:auto;border-radius:0;border:0;box-shadow:none}
.vp-hero-bg::after{content:"";position:absolute;inset:0;background:linear-gradient(to top,rgb(0 0 0/.82),rgb(0 0 0/.28) 58%,rgb(0 0 0/.4))}
.vp-hero--poster h1{font-size:calc(clamp(2.4rem,5.2vw,4.6rem)*var(--hs));line-height:1;max-width:17ch}
.vp-hero--poster .vp-hero-card{padding:clamp(18px,2.4vw,26px);border-radius:calc(var(--radius) + 4px);background:rgb(255 255 255/.12);border:1px solid rgb(255 255 255/.24);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}
.vp-hero--poster .vp-hero-card .vp-sub{margin:0}
.vp-hero--poster .vp-hero-card .vp-actions{margin-top:18px}
.vp-hero--poster .vp-hero-badges{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));border-top:1px solid var(--s-border);font-weight:600;font-size:.95rem}
.vp-hero--poster .vp-hero-badges li{padding:16px 16px 0 0}
@media (min-width:900px){.vp-hero--poster .vp-wrap{grid-template-columns:minmax(0,1.5fr) minmax(300px,1fr)}.vp-hero--poster .vp-hero-badges li+li{border-left:1px solid var(--s-border);padding-left:18px}}
.vp-hero--wordmark{background-image:var(--grain,linear-gradient(#0000,#0000)),repeating-radial-gradient(circle at 50% 120%,transparent 0 62px,color-mix(in srgb,var(--s-text) 9%,transparent) 63px 64px);background-size:180px,100% 100%}
.vp-hero--wordmark .vp-wrap{gap:18px;align-items:end;max-width:max(var(--width),1240px)}
.vp-hero-word{grid-area:word;margin:0;text-align:center;font-family:var(--font-heading);font-weight:800;text-transform:uppercase;white-space:nowrap;letter-spacing:-.05em;line-height:.8;font-size:min(calc(90vw/(var(--len)*.62)),calc(max(var(--width),1240px)/(var(--len)*.64)),15rem);color:var(--s-text)}
.vp-hero-corners{grid-area:corners;justify-content:space-between;gap:12px;font:500 .8rem/1.4 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;color:var(--s-text)}
.vp-hero-corners li::before{content:"("}.vp-hero-corners li::after{content:")"}
.vp-hero--wordmark .vp-hero-person{grid-area:person;justify-self:center;width:min(78%,380px);position:relative;z-index:1}
.vp-hero--wordmark .vp-hero-img{aspect-ratio:3/4;border-radius:999px 999px var(--radius) var(--radius)}
.vp-hero--wordmark .vp-hero-text{grid-area:text}
.vp-hero--wordmark h1{font-size:calc(clamp(1.7rem,3.2vw,2.8rem)*var(--hs));line-height:.98;max-width:14ch}
.vp-hero--wordmark .vp-hero-side{grid-area:side}
.vp-hero--wordmark .vp-hero-side .vp-sub{margin:0}
.vp-hero--wordmark .vp-wrap{grid-template-areas:"corners" "word" "person" "text" "side"}
.vp-hero--wordmark .vp-hero-person{margin-top:calc(-0.09 * min(calc(90vw/(var(--len)*.62)),15rem))}
@media (min-width:900px){.vp-hero--wordmark .vp-wrap{grid-template-columns:1fr minmax(260px,32%) 1fr;grid-template-areas:"corners corners corners" "word word word" "text person side"}.vp-hero--wordmark .vp-hero-person{margin-top:calc(-0.42 * min(calc(max(var(--width),1240px)/(var(--len)*.64)),15rem))}.vp-hero--wordmark .vp-hero-side{max-width:22rem;justify-self:end}}
.vp-hero--chips .vp-hero-person{position:relative;isolation:isolate;justify-self:center;width:min(86%,430px);margin-block:12px}
.vp-hero--chips .vp-hero-person::before{content:"";position:absolute;z-index:-1;inset:10% -9% -5%;border-radius:50%;background:color-mix(in srgb,var(--s-accent) 16%,transparent)}
.vp-hero--chips .vp-hero-img{aspect-ratio:3/4;border-radius:999px 999px var(--radius) var(--radius)}
.vp-hero-chips{gap:8px;margin-top:14px}
.vp-hero-chips li{padding:10px 14px;border-radius:14px;background:color-mix(in srgb,var(--bg) 90%,transparent);color:var(--text);border:1px solid var(--s-border);box-shadow:0 1px 2px rgb(0 0 0/.06),0 14px 32px -10px rgb(0 0 0/.22);font-weight:700;font-size:.9rem;line-height:1.25;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
@media (min-width:860px){.vp-hero--chips .vp-wrap{grid-template-columns:1.1fr 1fr}.vp-hero-chips{margin:0}.vp-hero-chips li{position:absolute;white-space:nowrap}.vp-hero-chips li:nth-child(1){top:11%;left:-17%;rotate:-3deg}.vp-hero-chips li:nth-child(2){top:46%;right:-15%;rotate:2deg}.vp-hero-chips li:nth-child(3){bottom:12%;left:-11%;rotate:1deg}.vp-hero-chips li:nth-child(4){bottom:-2%;right:4%;rotate:-2deg}}
`,
  render(section, context) {
    const { settings } = section;
    const layout = section.layout;
    const actions = [
      button(settings.primary, context, "primary"),
      button(settings.secondary, context, "secondary"),
    ].filter(Boolean);
    const badgeTexts = (settings.badges ?? []).filter((badge) => badge.text);
    const badges = (className: string, list = badgeTexts) =>
      list.length
        ? html`<ul class="vp-hero-badges ${className}">
            ${list.map((badge) => html`<li>${badge.text}</li>`)}
          </ul>`
        : null;
    const eyebrow = settings.eyebrow
      ? html`<p class="vp-eyebrow">${settings.eyebrow}</p>`
      : null;
    const heading = html`<h1>${accented(settings.heading)}</h1>`;
    const sub = settings.subheading
      ? html`<p class="vp-sub">${settings.subheading}</p>`
      : null;
    const buttons = actions.length
      ? html`<div class="vp-actions">${actions}</div>`
      : null;
    const picture = (width: number, height: number, sizes?: string) =>
      image(
        settings.image,
        { className: "vp-hero-img", width, height, eager: true, sizes },
        context,
      );
    const draw = (inner: ReturnType<typeof html>) =>
      frame(section, settings, context, inner);

    switch (layout) {
      case "editorial": {
        const photo = picture(940, 1175, "(max-width: 899px) 100vw, 470px");
        return draw(
          html`<div class="vp-hero-text">
              ${eyebrow}${heading}${sub}${buttons}${badges("vp-hero-facts")}
            </div>
            ${photo ? html`<figure class="vp-hero-fig">${photo}</figure>` : null}`,
        );
      }
      case "spotlight": {
        const photo = picture(1600, 900, "(max-width: 1079px) 100vw, 1040px");
        return draw(
          html`<span class="vp-hero-glow" aria-hidden="true"></span>
            <div class="vp-hero-text">
              ${eyebrow}${heading}${sub}${buttons}${badges("vp-hero-proof")}
            </div>
            ${photo ? html`<div class="vp-hero-frame">${photo}</div>` : null}`,
        );
      }
      case "poster": {
        const photo = picture(1920, 1080, "100vw");
        return draw(
          html`${photo ? html`<div class="vp-hero-bg">${photo}</div>` : null}
            <div class="vp-hero-text">${eyebrow}${heading}</div>
            ${sub || buttons ? html`<div class="vp-hero-card">${sub}${buttons}</div>` : null}
            ${badges("vp-hero-strip")}`,
        );
      }
      case "wordmark": {
        const word = (settings.bigWord || context.academyName).trim();
        const length = Math.max(3, Array.from(word).length);
        const photo = picture(760, 1013, "(max-width: 899px) 90vw, 380px");
        return draw(
          html`${badges("vp-hero-corners", badgeTexts.slice(0, 2))}
            <p class="vp-hero-word" style="--len:${String(length)}">${word}</p>
            ${photo ? html`<div class="vp-hero-person">${photo}</div>` : null}
            <div class="vp-hero-text">${eyebrow}${heading}</div>
            ${sub || buttons ? html`<div class="vp-hero-side">${sub}${buttons}</div>` : null}`,
        );
      }
      case "chips": {
        const photo = picture(860, 1147, "(max-width: 859px) 86vw, 430px");
        return draw(
          html`<div class="vp-hero-text">
              ${eyebrow}${heading}${sub}${buttons}
            </div>
            ${photo || badgeTexts.length ? html`<div class="vp-hero-person">${photo}${badges("vp-hero-chips")}</div>` : null}`,
        );
      }
      default: {
        const photo = picture(1200, 900);
        return draw(
          html`<div class="vp-hero-text">
              ${eyebrow}${heading}${sub}${buttons}${badges("vp-hero-proof")}
            </div>
            ${photo}`,
        );
      }
    }
  },
};
