import { SITE_SAFE_HREF } from "@veolms/contracts";
import { linkAttributes } from "../context.ts";
import { html, type Html } from "../html.ts";
import { frame, header, type SectionRenderer } from "./frame.ts";

/**
 * A few marks in plain words, turned into formatting: **bold**, *italic*
 * and [words](address). Everything else stays text, escaped; an address
 * that isn't safe to follow keeps its words and loses its link.
 */
export function inlineMarks(text: string): Html {
  const parts: Html[] = [];
  const pattern = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/gu;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0;
    if (at > last) parts.push(html`${text.slice(last, at)}`);
    if (match[1] !== undefined) parts.push(html`<strong>${match[1]}</strong>`);
    else if (match[2] !== undefined) parts.push(html`<em>${match[2]}</em>`);
    else {
      const words = match[3] ?? "";
      const href = match[4] ?? "";
      parts.push(
        SITE_SAFE_HREF.test(href)
          ? html`<a ${linkAttributes(href)}>${words}</a>`
          : html`${words}`,
      );
    }
    last = at + match[0].length;
  }
  if (last < text.length) parts.push(html`${text.slice(last)}`);
  return html`${parts}`;
}

/** Longer writing: paragraphs, headings, lists and quotes. */
export const richtext: SectionRenderer<"richtext"> = {
  css: `
.vp-richtext--narrow .vp-wrap{max-width:760px}
.vp-prose{font-size:1.06rem;line-height:1.75}
.vp-prose>*{margin:0 0 1em}
.vp-prose h3{font-family:var(--font-heading);font-weight:var(--heading-weight);font-size:calc(1.4rem*var(--hs));line-height:1.25;margin-top:1.6em}
.vp-prose ul{padding-inline-start:1.3em}
.vp-prose li{margin:.35em 0}
.vp-prose blockquote{margin-inline:0;padding:4px 0 4px 18px;border-inline-start:3px solid var(--s-accent);color:var(--s-muted);font-size:1.12rem}
.vp-prose a{color:var(--s-accent);text-underline-offset:3px}
`,
  render(section, context) {
    const { settings } = section;
    const blocks = settings.blocks.flatMap((block) => {
      const words = block.text.trim();
      if (!words) return [];
      switch (block.kind) {
        case "heading":
          return [html`<h3>${inlineMarks(words)}</h3>`];
        case "list":
          return [
            html`<ul>
              ${words
                .split(/\r?\n/u)
                .filter((line) => line.trim())
                .map((line) => html`<li>${inlineMarks(line.trim())}</li>`)}
            </ul>`,
          ];
        case "quote":
          return [html`<blockquote>${inlineMarks(words)}</blockquote>`];
        default:
          return words
            .split(/\r?\n\s*\r?\n/u)
            .map((paragraph) => html`<p>${inlineMarks(paragraph.trim())}</p>`);
      }
    });
    if (blocks.length === 0 && !settings.heading) return null;
    return frame(
      section,
      settings,
      context,
      html`${header(settings.heading)}
        <div class="vp-prose">${blocks}</div>`,
    );
  },
};
