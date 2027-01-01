/**
 * What the quiz panel's page is drawn with: VS Code's own colours and icon
 * shapes, and the small pieces of its markup. The lab's page is lab-page.ts.
 */

import { escapeHtml as esc } from "./panel-chrome.ts";

/** VS Code's own icon shapes: the panels load no font. `label` is what the icon says, where it says something. */
export const icon = (d: string, tone = "", label?: string) =>
  `<svg class="ci${tone && ` ${tone}`}" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}><path d="${d}"/></svg>`;
// The codicons play, pass-filled, error, lightbulb, close and warning.
export const PLAY =
  "M13.23 6.67Q13.71 6.99 13.89 7.49Q14.08 8 13.89 8.51Q13.71 9.01 13.23 9.33L5.23 13.81Q4.75 14.08 4.21 13.97Q3.68 13.87 3.33 13.47Q2.99 13.07 2.99 12.48V3.52Q2.99 2.93 3.33 2.53Q3.68 2.13 4.21 2.03Q4.75 1.92 5.23 2.19ZM4 12.48Q4 12.8 4.24 12.93Q4.48 13.07 4.75 12.96L12.75 8.43Q13.01 8.27 13.01 8Q13.01 7.73 12.75 7.57L4.75 3.04Q4.48 2.93 4.24 3.07Q4 3.2 4 3.52Z";
export const PASSED =
  "M1.01 8Q1.01 6.08 1.95 4.48Q2.88 2.88 4.48 1.95Q6.08 1.01 8 1.01Q9.92 1.01 11.52 1.95Q13.12 2.88 14.05 4.48Q14.99 6.08 14.99 8Q14.99 9.92 14.05 11.52Q13.12 13.12 11.52 14.05Q9.92 14.99 8 14.99Q6.08 14.99 4.48 14.05Q2.88 13.12 1.95 11.52Q1.01 9.92 1.01 8ZM7.36 10.35 11.36 6.35Q11.52 6.19 11.52 6Q11.52 5.81 11.36 5.65Q11.2 5.49 10.99 5.49Q10.77 5.49 10.67 5.65L6.99 9.28L5.33 7.63Q5.23 7.52 5.01 7.52Q4.8 7.52 4.64 7.65Q4.48 7.79 4.48 8Q4.48 8.21 4.64 8.37L6.67 10.35Q6.77 10.51 6.99 10.51Q7.2 10.51 7.36 10.35Z";
export const FAILED =
  "M1.01 8Q1.01 6.08 1.95 4.48Q2.88 2.88 4.48 1.95Q6.08 1.01 8 1.01Q9.92 1.01 11.52 1.95Q13.12 2.88 14.05 4.48Q14.99 6.08 14.99 8Q14.99 9.92 14.05 11.52Q13.12 13.12 11.52 14.05Q9.92 14.99 8 14.99Q6.08 14.99 4.48 14.05Q2.88 13.12 1.95 11.52Q1.01 9.92 1.01 8ZM2.03 8Q2.03 9.65 2.83 11.01Q3.63 12.37 4.99 13.17Q6.35 13.97 8 13.97Q9.65 13.97 11.01 13.17Q12.37 12.37 13.2 11.01Q14.03 9.65 14.03 8Q14.03 6.35 13.2 4.99Q12.37 3.63 11.01 2.8Q9.65 1.97 8 1.97Q6.35 1.97 4.99 2.8Q3.63 3.63 2.83 4.99Q2.03 6.35 2.03 8ZM10.88 10.13Q10.99 10.29 10.99 10.51Q10.99 10.72 10.85 10.85Q10.72 10.99 10.51 10.99Q10.29 10.99 10.13 10.83L8 8.69L5.87 10.83Q5.71 10.99 5.49 10.99Q5.28 10.99 5.15 10.85Q5.01 10.72 5.01 10.51Q5.01 10.29 5.12 10.13L7.31 8L5.12 5.87Q5.01 5.71 5.01 5.49Q5.01 5.28 5.15 5.15Q5.28 5.01 5.49 5.01Q5.71 5.01 5.87 5.17L8 7.31L10.13 5.17Q10.29 5.01 10.51 5.01Q10.72 5.01 10.85 5.15Q10.99 5.28 10.99 5.49Q10.99 5.71 10.83 5.87H10.88L8.69 8Z";
const BULB =
  "M2.77 6.24Q2.77 4.69 3.52 3.41Q4.27 2.29 5.47 1.65Q6.67 1.01 8.05 1.01Q9.44 1.01 10.64 1.71Q11.84 2.4 12.53 3.6Q13.23 4.8 13.23 6.24Q13.23 7.52 12.75 8.53Q12.43 9.12 11.79 9.87Q11.41 10.29 11.36 10.4L10.45 13.87Q10.29 14.4 9.89 14.69Q9.49 14.99 8.96 14.99H7.04Q6.51 14.99 6.11 14.69Q5.71 14.4 5.55 13.87L4.64 10.4Q4.59 10.29 4.21 9.87Q3.57 9.12 3.25 8.53Q2.77 7.52 2.77 6.24ZM10.4 10.13Q10.45 9.92 10.67 9.65L11.04 9.17Q11.63 8.53 11.84 8.05Q12.27 7.25 12.27 6.24Q12.27 5.12 11.68 4.13Q11.09 3.15 10.13 2.59Q9.17 2.03 8.05 2.03Q6.93 2.03 5.95 2.53Q4.96 3.04 4.35 4Q3.73 4.96 3.73 6.24Q3.73 7.25 4.16 8.05Q4.37 8.53 4.96 9.17L5.33 9.65Q5.55 9.92 5.6 10.13L5.81 10.99H10.19ZM8.96 13.97Q9.17 13.97 9.31 13.89Q9.44 13.81 9.49 13.65L9.92 12H6.08L6.56 13.65Q6.56 13.81 6.69 13.89Q6.83 13.97 7.04 13.97Z";
const CLOSE =
  "M13.49 14.03Q13.28 14.03 13.17 13.87L8 8.69L2.83 13.87Q2.72 14.03 2.51 14.03Q2.29 14.03 2.13 13.87Q1.97 13.71 1.97 13.49Q1.97 13.28 2.13 13.17L7.31 8L2.13 2.83Q1.97 2.72 1.97 2.51Q1.97 2.29 2.13 2.13Q2.29 1.97 2.51 1.97Q2.72 1.97 2.88 2.13L8 7.31L13.17 2.13Q13.33 1.97 13.52 1.97Q13.71 1.97 13.87 2.13Q14.03 2.29 14.03 2.51Q14.03 2.72 13.87 2.83L8.69 8L13.87 13.17Q13.97 13.28 13.97 13.49Q13.97 13.71 13.84 13.87Q13.71 14.03 13.49 14.03Z";
const WARN =
  "M9.23 1.71 14.83 11.95Q14.99 12.27 14.99 12.64Q14.99 13.17 14.59 13.57Q14.19 13.97 13.6 14.03L2.4 13.97Q1.81 13.97 1.41 13.57Q1.01 13.17 1.01 12.64Q1.01 12.27 1.17 11.95L6.77 1.71Q6.99 1.39 7.31 1.2Q7.63 1.01 8 1.01Q8.37 1.01 8.69 1.2Q9.01 1.39 9.23 1.71ZM2.03 12.64Q2.03 12.8 2.13 12.91Q2.24 13.01 2.4 13.01H13.6Q13.76 13.01 13.89 12.91Q14.03 12.8 14.03 12.67Q14.03 12.53 13.97 12.43L8.32 2.19Q8.21 1.97 8 1.97Q7.79 1.97 7.68 2.19L2.03 12.43Q2.03 12.53 1.97 12.64ZM8.48 5.49V9.01Q8.48 9.23 8.35 9.36Q8.21 9.49 8 9.49Q7.79 9.49 7.65 9.36Q7.52 9.23 7.52 9.01V5.49Q7.52 5.28 7.65 5.15Q7.79 5.01 8 5.01Q8.21 5.01 8.35 5.15Q8.48 5.28 8.48 5.49ZM7.25 11.25Q7.25 10.93 7.47 10.72Q7.68 10.51 8 10.51Q8.32 10.51 8.53 10.72Q8.75 10.93 8.75 11.25Q8.75 11.57 8.53 11.79Q8.32 12 8 12Q7.68 12 7.47 11.79Q7.25 11.57 7.25 11.25Z";

/** The panels' stylesheet, in VS Code's own measures and only --vscode-* colours. */
export const CSS = `
body{margin:0;padding:0}
.nat{padding:10px 16px 14px;color:var(--vscode-foreground);font:13px/18px var(--vscode-font-family);display:grid;gap:10px;align-content:start}
.nat *{box-sizing:border-box}
.nat h1,.nat h2,.nat p,.nat ul{margin:0;padding:0;list-style:none}
.nat .cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,320px);gap:12px 24px}
.nat .cols.one{grid-template-columns:minmax(0,1fr)}
.nat .col{display:grid;gap:10px;align-content:start;min-width:0}
.nat .side{border-inline-start:1px solid var(--vscode-panel-border);padding-inline-start:24px}
.nat .who{display:flex;align-items:center;gap:8px;min-width:0}
.nat .who h1{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nat .who>span:not(.logo),.nat .dim{color:var(--vscode-descriptionForeground)}
.nat .who>span{white-space:nowrap}
.nat h2{font-size:11px;font-weight:600}
.nat .logo{flex:none;display:flex;justify-content:center;width:13px;height:16px}
.nat p{overflow-wrap:anywhere}
.nat button{font:inherit;color:inherit}
.nat .btns{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.nat .btn{display:inline-flex;align-items:center;gap:6px;min-height:26px;max-width:100%;padding:3px 10px;border-radius:4px;border:1px solid var(--vscode-button-border,transparent);background:var(--vscode-button-background);color:var(--vscode-button-foreground);font-size:12px;text-align:start;overflow-wrap:anywhere;cursor:pointer}
.nat .btn:hover{background:var(--vscode-button-hoverBackground)}
.nat .btn.second{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);border-color:var(--vscode-button-secondaryBorder,var(--vscode-contrastBorder,transparent))}
.nat .btn.second:hover{background:var(--vscode-button-secondaryHoverBackground)}
.nat .btn:disabled{opacity:.5;cursor:default}
.nat kbd{font:11px var(--vscode-font-family);opacity:.8;color:inherit;background:none;border:0;box-shadow:none;padding:0}
.nat .link{border:0;background:none;padding:0;color:var(--vscode-textLink-foreground);cursor:pointer}
.nat .link:hover{color:var(--vscode-textLink-activeForeground);text-decoration:underline}
.nat .result{display:grid;gap:4px;justify-items:start}
.nat .note{display:flex;gap:6px;color:var(--vscode-descriptionForeground)}
.nat .rows{display:grid;margin-inline:-6px}
.nat .row{display:flex;align-items:flex-start;gap:6px;width:100%;min-height:22px;padding:2px 6px;border:0;border-radius:4px;background:none;text-align:start}
.nat button.row{cursor:pointer}
.nat button.row:hover{background:var(--vscode-list-hoverBackground)}
.nat button.row:disabled{background:none;cursor:default}
.nat .row .grow{flex:1;min-width:0;overflow-wrap:anywhere}
.nat .side .row .grow{white-space:pre-line}
.nat .row small{display:block;font:12px/18px var(--vscode-editor-font-family);color:var(--vscode-descriptionForeground)}
.nat .ci{flex:none;width:16px;height:18px}
.nat .row small.plain{font-family:inherit}
.nat .pass{color:var(--vscode-testing-iconPassed)}
.nat .fail{color:var(--vscode-testing-iconFailed)}
.nat .quiet{color:var(--vscode-icon-foreground)}
.nat .tip{display:flex;gap:8px;align-items:flex-start;padding:5px 8px;border-radius:4px;background:var(--vscode-textBlockQuote-background);border:1px solid var(--vscode-widget-border,var(--vscode-contrastBorder,transparent))}
.nat .tip .grow{flex:1}
.nat .tip>.ci{color:var(--vscode-textLink-foreground)}
.nat .tip button{border:0;background:none;padding:4px;margin:-4px;cursor:pointer}
.nat .err{color:var(--vscode-errorForeground)}
.nat .post{width:100%;height:clamp(72px,calc(100vh - 118px),240px);background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-widget-border));border-radius:4px;padding:6px 8px;font:12px/1.5 var(--vscode-editor-font-family);resize:vertical}
/* quiz */
.nat .ask{font-weight:600;white-space:pre-wrap}
.nat code{font-family:var(--vscode-editor-font-family);background:var(--vscode-textCodeBlock-background);padding:0 4px;border-radius:3px}
.nat .post.answer{max-width:560px;height:90px;font:inherit}
.nat .opts{display:grid;gap:4px;max-width:560px}
.nat .opt{display:flex;align-items:center;gap:8px;min-height:28px;padding:4px 8px;border-radius:4px;border:1px solid var(--vscode-input-border,var(--vscode-widget-border));background:none;text-align:start;cursor:pointer}
.nat .opt:hover{background:var(--vscode-list-hoverBackground)}
.nat .opt[aria-checked=true]{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground,var(--vscode-foreground));border-color:var(--vscode-focusBorder)}
.nat .opt .grow{flex:1;min-width:0;overflow-wrap:anywhere}
.nat .key{min-width:18px;text-align:center;font-size:11px;line-height:16px;border-radius:3px;border:1px solid var(--vscode-widget-border);color:var(--vscode-descriptionForeground)}
.nat .opt[aria-checked=true] .key{color:inherit}
.nat :focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:-1px}
@media(max-width:560px){.nat .cols{grid-template-columns:minmax(0,1fr)}.nat .side{border:0;padding:0}}
`;

/** Page script for a button that had the keyboard to keep it over a redraw; needs `vs`, and gives `set`. */
export const KEEP_FOCUS = `const set=o=>vs.setState(Object.assign({},vs.getState(),o));
// A redraw is a new page: the button that had the keyboard gets it back. Left (for the editor, say), it is forgotten.
document.addEventListener("focusin",e=>{const b=e.target.closest("button[data-type]");set({b:b?{t:b.dataset.type,n:b.dataset.n}:null})});
document.addEventListener("focusout",()=>set({b:null}));
const on=(vs.getState()||{}).b;
if(on){const b=[...document.querySelectorAll("button[data-type]")].find(x=>x.dataset.type===on.t&&x.dataset.n===on.n);if(b&&!b.disabled)b.focus({preventScroll:true});else set({b:null})}
// VS Code puts the old scroll position back after a redraw, but only on a page that is still at 0: another question, result or lab starts at the top.
const who=document.querySelector(".who")?.textContent;
if(who!==(vs.getState()||{}).who){set({who});scrollTo(0,1)}`;

/** A line of a list; a button when pressing it does something (`press` holds its attributes). */
export function row(
  mark: string,
  words: string,
  press?: string,
  tail = "",
): string {
  const inner = `${mark}<span class="grow">${words}</span>${tail}`;
  return press
    ? `<li><button class="row" ${press}>${inner}</button></li>`
    : `<li class="row">${inner}</li>`;
}

export const list = (rows: string[]) =>
  rows.length ? `<ul class="rows">${rows.join("")}</ul>` : "";

export const button = (press: string, words: string, second = true) =>
  `<button class="btn${second ? " second" : ""}" ${press}>${words}</button>`;

/** The panel's first line: the logo, what this is, and the place in it. */
export const whoLine = (logo: string, title: string, place?: string) =>
  `<div class="who"><span class="logo">${logo}</span><h1 title="${esc(title)}">${esc(title)}</h1>${place ? `<span>${esc(place)}</span>` : ""}</div>`;

export const tipBox = (tip?: { text: string }) =>
  tip
    ? `<div class="tip">${icon(BULB)}<span class="grow">${esc(tip.text)}</span><button data-type="tipClose" aria-label="Close this tip">${icon(CLOSE, "quiet")}</button></div>`
    : "";

/** A quiet line, with the warning sign unless it is only news; `role` is for screen readers. */
export const note = (words: string, warn = true, role?: string) =>
  `<p class="note">${warn ? icon(WARN) : ""}<span${role ? ` role="${role}"` : ""}>${esc(words)}</span></p>`;
