import type { SiteSectionSettings } from "@veolms/contracts";
import { linkAttributes, resolveLink } from "../context.ts";
import { html } from "../html.ts";
import { editorNote } from "../context.ts";
import { frame, header, type SectionRenderer } from "./frame.ts";

type Network = SiteSectionSettings<"social">["items"][number]["network"];

/** The names people know these places by. */
const NETWORK_NAMES: Record<Network, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  x: "X",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  github: "GitHub",
  website: "Website",
  email: "Email",
};

/** Simple marks, drawn here so no icon font or other site is loaded. */
const MARK = html`<svg
  viewBox="0 0 24 24"
  width="20"
  height="20"
  aria-hidden="true"
>
  <path
    d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
  />
</svg>`;

/** Where to follow the creator: a row of links, or cards. */
export const social: SectionRenderer<"social"> = {
  css: `
.vp-social-list{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:12px}
.vp-social--row .vp-head,.vp-social--row .vp-social-list{justify-content:center;text-align:center;margin-inline:auto}
.vp-social-list a{display:inline-flex;align-items:center;gap:10px;min-height:48px;padding:10px 18px;border-radius:999px;border:1px solid var(--s-border);color:var(--s-text);text-decoration:none;font-weight:600;transition:border-color .2s,background .2s}
.vp-social-list a:hover{border-color:var(--s-accent);background:color-mix(in srgb,var(--s-accent) 10%,transparent)}
.vp-social--cards .vp-social-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}
.vp-social--cards .vp-social-list a{border-radius:var(--radius);background:var(--s-card);padding:16px 18px;min-height:64px}
.vp-social-list svg{color:var(--s-accent);flex:none}
`,
  render(section, context) {
    const { settings } = section;
    const links = settings.items.flatMap((item) => {
      const href = resolveLink(item.link, context);
      if (!href) return [];
      const label = item.label || NETWORK_NAMES[item.network];
      return [
        html`<li>
          <a ${linkAttributes(href)}>${MARK}<span>${label}</span></a>
        </li>`,
      ];
    });
    if (links.length === 0) {
      const note = editorNote(context, "Add a link to show this section.");
      return note ? frame(section, settings, context, note) : null;
    }
    return frame(
      section,
      settings,
      context,
      html`${header(settings.heading)}
        <ul class="vp-social-list">
          ${links}
        </ul>`,
    );
  },
};
