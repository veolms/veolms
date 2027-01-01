/**
 * The panel's own frame around the site's page: the way in (breadcrumb), the
 * lesson's parts as tabs, the part's header, and the footer link. Pure: data
 * in, HTML text out. Every text is escaped, icons are inline SVG (Phosphor
 * paths, copied), nothing here runs script or sets a style attribute.
 */

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => escapes[c]!);

export type PartKind = "notes" | "quiz" | "lab" | "web";

export interface ChromeData {
  /** Course, section, lesson. */
  crumbs: string[];
  /** Tabs are drawn only for two or more. */
  parts: {
    kind: PartKind;
    label: string;
    current: boolean;
    mark?: "pass" | "fail";
  }[];
  header: {
    kind: PartKind | "locked";
    title: string;
    state?: { icon: "pass" | "fail" | "none" | "lock"; text: string };
  };
  footer?: { text: string };
  /** A lesson that cannot be opened: this takes the page's place. */
  message?: string;
}

// Phosphor icon paths (viewBox 256), copied; no runtime dependency.
const PATHS = {
  thumb:
    "M234,80.12A24,24,0,0,0,216,72H160V56a40,40,0,0,0-40-40,8,8,0,0,0-7.16,4.42L75.06,96H32a16,16,0,0,0-16,16v88a16,16,0,0,0,16,16H204a24,24,0,0,0,23.82-21l12-96A24,24,0,0,0,234,80.12ZM32,112H72v88H32Z",
  notes:
    "M168,128a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,128Zm-8,24H96a8,8,0,0,0,0,16h64a8,8,0,0,0,0-16ZM216,40V200a32,32,0,0,1-32,32H72a32,32,0,0,1-32-32V40a8,8,0,0,1,8-8H72V24a8,8,0,0,1,16,0v8h32V24a8,8,0,0,1,16,0v8h32V24a8,8,0,0,1,16,0v8h24A8,8,0,0,1,216,40Zm-16,8H184v8a8,8,0,0,1-16,0V48H136v8a8,8,0,0,1-16,0V48H88v8a8,8,0,0,1-16,0V48H56V200a16,16,0,0,0,16,16H184a16,16,0,0,0,16-16Z",
  quiz: "M176,232a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h80A8,8,0,0,1,176,232Zm40-128a87.55,87.55,0,0,1-33.64,69.21A16.24,16.24,0,0,0,176,186v6a16,16,0,0,1-16,16H96a16,16,0,0,1-16-16v-6a16,16,0,0,0-6.23-12.66A87.59,87.59,0,0,1,40,104.49C39.74,56.83,78.26,17.14,125.88,16A88,88,0,0,1,216,104Zm-16,0a72,72,0,0,0-73.74-72c-39,.92-70.47,33.39-70.26,72.39a71.65,71.65,0,0,0,27.64,56.3A32,32,0,0,1,96,186v6h64v-6a32.15,32.15,0,0,1,12.47-25.35A71.65,71.65,0,0,0,200,104Zm-16.11-9.34a57.6,57.6,0,0,0-46.56-46.55,8,8,0,0,0-2.66,15.78c16.57,2.79,30.63,16.85,33.44,33.45A8,8,0,0,0,176,104a9,9,0,0,0,1.35-.11A8,8,0,0,0,183.89,94.66Z",
  lab: "M69.12,94.15,28.5,128l40.62,33.85a8,8,0,1,1-10.24,12.29l-48-40a8,8,0,0,1,0-12.29l48-40a8,8,0,0,1,10.24,12.3Zm176,27.7-48-40a8,8,0,1,0-10.24,12.3L227.5,128l-40.62,33.85a8,8,0,1,0,10.24,12.29l48-40a8,8,0,0,0,0-12.29ZM162.73,32.48a8,8,0,0,0-10.25,4.79l-64,176a8,8,0,0,0,4.79,10.26A8.14,8.14,0,0,0,96,224a8,8,0,0,0,7.52-5.27l64-176A8,8,0,0,0,162.73,32.48Z",
  web: "M128,24h0A104,104,0,1,0,232,128,104.12,104.12,0,0,0,128,24Zm88,104a87.61,87.61,0,0,1-3.33,24H174.16a157.44,157.44,0,0,0,0-48h38.51A87.61,87.61,0,0,1,216,128ZM102,168H154a115.11,115.11,0,0,1-26,45A115.27,115.27,0,0,1,102,168Zm-3.9-16a140.84,140.84,0,0,1,0-48h59.88a140.84,140.84,0,0,1,0,48ZM40,128a87.61,87.61,0,0,1,3.33-24H81.84a157.44,157.44,0,0,0,0,48H43.33A87.61,87.61,0,0,1,40,128ZM154,88H102a115.11,115.11,0,0,1,26-45A115.27,115.27,0,0,1,154,88Zm52.33,0H170.71a135.28,135.28,0,0,0-22.3-45.6A88.29,88.29,0,0,1,206.37,88ZM107.59,42.4A135.28,135.28,0,0,0,85.29,88H49.63A88.29,88.29,0,0,1,107.59,42.4ZM49.63,168H85.29a135.28,135.28,0,0,0,22.3,45.6A88.29,88.29,0,0,1,49.63,168Zm98.78,45.6a135.28,135.28,0,0,0,22.3-45.6h35.66A88.29,88.29,0,0,1,148.41,213.6Z",
  lock: "M208,80H176V56a48,48,0,0,0-96,0V80H48A16,16,0,0,0,32,96V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V96A16,16,0,0,0,208,80Zm-80,84a12,12,0,1,1,12-12A12,12,0,0,1,128,164Zm32-84H96V56a32,32,0,0,1,64,0Z",
  caret:
    "M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z",
  pass: "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm45.66,85.66-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z",
  fail: "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm37.66,130.34a8,8,0,0,1-11.32,11.32L128,139.31l-26.34,26.35a8,8,0,0,1-11.32-11.32L116.69,128,90.34,101.66a8,8,0,0,1,11.32-11.32L128,116.69l26.34-26.35a8,8,0,0,1,11.32,11.32L139.31,128Z",
  none: "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Z",
  out: "M224,104a8,8,0,0,1-16,0V59.32l-66.33,66.34a8,8,0,0,1-11.32-11.32L196.68,48H152a8,8,0,0,1,0-16h64a8,8,0,0,1,8,8Zm-40,24a8,8,0,0,0-8,8v72H48V80h72a8,8,0,0,0,0-16H48A16,16,0,0,0,32,80V208a16,16,0,0,0,16,16H176a16,16,0,0,0,16-16V136A8,8,0,0,0,184,128Z",
  flask:
    "M221.69,199.77,160,96.92V40h8a8,8,0,0,0,0-16H88a8,8,0,0,0,0,16h8V96.92L34.31,199.77A16,16,0,0,0,48,224H208a16,16,0,0,0,13.72-24.23Zm-90.08-42.91c-15.91-8.05-31.05-12.32-45.22-12.81l24.47-40.8A7.93,7.93,0,0,0,112,99.14V40h32V99.14a7.93,7.93,0,0,0,1.14,4.11L183.36,167C171.4,169.34,154.29,168.34,131.61,156.86Z",
  down: "M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,48,88H208a8,8,0,0,1,5.66,13.66Z",
  sidebar:
    "M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,160H88V56H216V200Z",
  left: "M168,48V208a8,8,0,0,1-13.66,5.66l-80-80a8,8,0,0,1,0-11.32l80-80A8,8,0,0,1,168,48Z",
  right:
    "M181.66,133.66l-80,80A8,8,0,0,1,88,208V48a8,8,0,0,1,13.66-5.66l80,80A8,8,0,0,1,181.66,133.66Z",
  play: "M240,128a15.74,15.74,0,0,1-7.6,13.51L88.32,229.65a16,16,0,0,1-16.2.3A15.86,15.86,0,0,1,64,216.13V39.87a15.86,15.86,0,0,1,8.12-13.82,16,16,0,0,1,16.2.3L232.4,114.49A15.74,15.74,0,0,1,240,128Z",
  signpost:
    "M246,117.35,212.33,154.7a16,16,0,0,1-11.89,5.3H136v64a8,8,0,0,1-16,0V160H40a16,16,0,0,1-16-16V80A16,16,0,0,1,40,64h80V32a8,8,0,0,1,16,0V64h64.44a16,16,0,0,1,11.89,5.3L246,106.65A8,8,0,0,1,246,117.35Z",
  dot: "M232,128A104,104,0,1,1,128,24,104.13,104.13,0,0,1,232,128Z",
  skip: "M208,40V216a8,8,0,0,1-16,0V146.77L72.43,221.55A15.95,15.95,0,0,1,48,208.12V47.88A15.95,15.95,0,0,1,72.43,34.45L192,109.23V40a8,8,0,0,1,16,0Z",
  crosshair:
    "M176,136h23.54A72.11,72.11,0,0,1,136,199.54V176a8,8,0,0,0-16,0v23.54A72.11,72.11,0,0,1,56.46,136H80a8,8,0,0,0,0-16H56.46A72.11,72.11,0,0,1,120,56.46V80a8,8,0,0,0,16,0V56.46A72.11,72.11,0,0,1,199.54,120H176a8,8,0,0,0,0,16Zm56-8A104,104,0,1,1,128,24,104.11,104.11,0,0,1,232,128Zm-16,0a88,88,0,1,0-88,88A88.1,88.1,0,0,0,216,128Z",
  bulb: "M176,232a8,8,0,0,1-8,8H88a8,8,0,0,1,0-16h80A8,8,0,0,1,176,232Zm40-128a87.55,87.55,0,0,1-33.64,69.21A16.24,16.24,0,0,0,176,186v6a16,16,0,0,1-16,16H96a16,16,0,0,1-16-16v-6a16,16,0,0,0-6.23-12.66A87.59,87.59,0,0,1,40,104.49C39.74,56.83,78.26,17.14,125.88,16A88,88,0,0,1,216,104Zm-32.11-9.34a57.6,57.6,0,0,0-46.56-46.55,8,8,0,0,0-2.66,15.78c16.57,2.79,30.63,16.85,33.44,33.45A8,8,0,0,0,176,104a9,9,0,0,0,1.35-.11A8,8,0,0,0,183.89,94.66Z",
  eye: "M247.31,124.76c-.35-.79-8.82-19.58-27.65-38.41C194.57,61.26,162.88,48,128,48S61.43,61.26,36.34,86.35C17.51,105.18,9,124,8.69,124.76a8,8,0,0,0,0,6.5c.35.79,8.82,19.57,27.65,38.4C61.43,194.74,93.12,208,128,208s66.57-13.26,91.66-38.34c18.83-18.83,27.3-37.61,27.65-38.4A8,8,0,0,0,247.31,124.76ZM128,168a40,40,0,1,1,40-40A40,40,0,0,1,128,168Z",
  chat: "M128,24A104,104,0,0,0,36.18,176.88L24.83,210.93a16,16,0,0,0,20.24,20.24l34.05-11.35A104,104,0,1,0,128,24ZM84,140a12,12,0,1,1,12-12A12,12,0,0,1,84,140Zm44,0a12,12,0,1,1,12-12A12,12,0,0,1,128,140Zm44,0a12,12,0,1,1,12-12A12,12,0,0,1,172,140Z",
  send: "M231.4,44.34s0,.1,0,.15l-58.2,191.94a15.88,15.88,0,0,1-14,11.51q-.69.06-1.38.06a15.86,15.86,0,0,1-14.42-9.15L107,164.15a4,4,0,0,1,.77-4.58l57.92-57.92a8,8,0,0,0-11.31-11.31L96.43,148.26a4,4,0,0,1-4.58.77L17.08,112.64a16,16,0,0,1,2.49-29.8l191.94-58.2.15,0A16,16,0,0,1,231.4,44.34Z",
  close:
    "M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z",
} as const;

export const svg = (name: keyof typeof PATHS, size: number, cls = "") =>
  `<svg${cls ? ` class="${cls}"` : ""} width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false"><path d="${PATHS[name]}"/></svg>`;

export const press = (attrs: string, cls: string, inner: string) =>
  `<button type="button" class="${cls}" ${attrs}>${inner}</button>`;

export const acts = (buttons: string) => `<div class="acts">${buttons}</div>`;

export function ago(iso: string, now: number): string {
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!(min >= 1)) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

const tile = (kind: PartKind | "locked", large = false) =>
  `<span class="tile t-${kind}${large ? " lg" : ""}">${svg(kind === "locked" ? "lock" : kind, large ? 18 : 12)}</span>`;

const MARKS = {
  pass: { icon: "pass", cls: "s-pass", word: "Passed" },
  fail: { icon: "fail", cls: "s-fail", word: "Checks failing" },
} as const;

/** The part tabs (two or more), shaped like VS Code's own tabs. */
function renderParts(parts: ChromeData["parts"]): string {
  if (parts.length < 2) return "";
  const buttons = parts
    .map((part, index) => {
      const mark = part.mark ? MARKS[part.mark] : undefined;
      return `<button type="button" data-part="${index}"${part.current ? ' aria-current="true"' : ""}>${tile(part.kind)}${escapeHtml(part.label)}${mark ? `${svg(mark.icon, 13, `mark ${mark.cls}`)}<span class="vh">${mark.word}</span>` : ""}</button>`;
    })
    .join("");
  return `<nav class="parts" aria-label="Parts of this lesson">${buttons}</nav>`;
}

const STATE_CLASS = {
  pass: "s-pass",
  fail: "s-fail",
  none: "",
  lock: "",
} as const;

/** The frame's HTML, to put in the panel's `#chrome` (and to send again after a result). */
export function renderChrome(data: ChromeData): string {
  const last = data.crumbs.length - 1;
  const crumbs = data.crumbs
    .map((text, i) =>
      i === last
        ? `<span class="cur">${escapeHtml(text)}</span>`
        : `<span>${escapeHtml(text)}</span>${svg("caret", 14)}`,
    )
    .join("");
  const state = data.header.state;
  const header = `<header class="phead">${tile(data.header.kind, true)}<div><h1>${escapeHtml(data.header.title)}</h1>${state ? `<span class="state">${svg(state.icon, 14, STATE_CLASS[state.icon])}${escapeHtml(state.text)}</span>` : ""}</div></header>`;
  return (
    `<nav class="crumbs" aria-label="Where you are">${crumbs}</nav>` +
    renderParts(data.parts) +
    header +
    (data.message ? `<p class="msg">${escapeHtml(data.message)}</p>` : "") +
    (data.footer
      ? `<footer class="foot"><a href="#" data-site>${svg("out", 14)}${escapeHtml(data.footer.text)}</a></footer>`
      : "")
  );
}

/** The frame's styles, from VS Code's own colour names. Sizes are those of the approved mock-up. */
export const chromeCss = `
html,body{margin:0;padding:0;height:100%}
body{display:flex;flex-direction:column;overflow:hidden;background:var(--vscode-editor-background);color:var(--vscode-foreground);font:var(--vscode-font-size)/1.4 var(--vscode-font-family);--tile-notes:#E08A3C;--tile-quiz:#E3B341;--tile-practice:#62bd82;--tile-glyph:#0d1219}
#chrome{display:contents}
#chrome>*{order:0;flex:none}
#stage{order:1;flex:1;min-height:0;position:relative}
#chrome>.foot{order:2}
#page{display:block;width:100%;height:100%;border:0}
button,a{font:inherit}
:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.s-pass{color:var(--vscode-testing-iconPassed)}
.s-fail{color:var(--vscode-testing-iconFailed)}
svg{flex:none}
.tile{display:inline-grid;place-items:center;flex:none;width:16px;height:16px;border-radius:4px;color:var(--tile-glyph);box-shadow:0 0 0 1px var(--vscode-contrastBorder)}
.tile.lg{width:32px;height:32px;border-radius:8px}
.t-notes{background:var(--tile-notes)}
.t-quiz{background:var(--tile-quiz)}
.t-lab,.t-web{background:var(--tile-practice)}
.t-locked{background:var(--vscode-widget-border);color:var(--vscode-descriptionForeground)}
.crumbs{height:22px;display:flex;align-items:center;gap:2px;padding:0 12px;font-size:12px;color:var(--vscode-breadcrumb-foreground);white-space:nowrap;overflow:hidden}
.crumbs svg{opacity:.8}
.crumbs .cur{color:var(--vscode-foreground);overflow:hidden;text-overflow:ellipsis}
.parts{display:flex;gap:4px;padding:0 14px;border-bottom:1px solid var(--vscode-panel-border);overflow-x:auto;scrollbar-width:none}
.parts button{display:inline-flex;align-items:center;gap:7px;height:33px;color:var(--vscode-tab-inactiveForeground);background:none;border:0;border-bottom:1px solid transparent;padding:0 6px;cursor:pointer;white-space:nowrap}
.parts button:hover{color:var(--vscode-foreground)}
.parts button[aria-current="true"]{color:var(--vscode-tab-activeForeground);border-bottom-color:var(--vscode-panelTitle-activeBorder)}
.parts .tile{opacity:.55;transition:opacity .15s ease}
.parts button:hover .tile,.parts button[aria-current="true"] .tile{opacity:1}
.phead{display:grid;grid-template-columns:auto 1fr;gap:12px;align-items:center;padding:14px 24px 10px}
.phead h1{margin:0;font-size:15px;line-height:1.3;font-weight:600;color:var(--vscode-tab-activeForeground)}
.state{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--vscode-descriptionForeground);margin-top:2px}
.msg{margin:0;padding:6px 24px;font-size:13px;line-height:1.6}
.foot{border-top:1px solid var(--vscode-panel-border);padding:8px 24px;font-size:12px}
.foot a{color:var(--vscode-textLink-foreground);text-decoration:none;display:inline-flex;align-items:center;gap:5px}
.foot a:hover{text-decoration:underline}
.skel{position:absolute;inset:0;padding:6px 24px;background:var(--vscode-editor-background)}
#stage:not(.loading) .skel{display:none}
.sk{height:12px;border-radius:3px;margin:10px 0;background:linear-gradient(90deg,var(--vscode-widget-border) 0%,var(--vscode-textCodeBlock-background) 50%,var(--vscode-widget-border) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite}
.sk:nth-child(1){width:92%}.sk:nth-child(2){width:84%}.sk:nth-child(3){width:40%}.sk:nth-child(4){width:88%}.sk:nth-child(5){width:70%}
@keyframes shimmer{from{background-position:100% 0}to{background-position:-100% 0}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition-duration:0s!important;animation:none!important}}
`;
