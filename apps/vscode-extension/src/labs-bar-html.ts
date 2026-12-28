/**
 * The left bar's page: the learner's labs, by course and lesson. Pure: data in,
 * HTML text out. Every text is escaped. Sizes and colours are those of the
 * approved drawing, in every VS Code theme.
 */

import type { Size } from "./lab-width.ts";
import type { BarCourse, BarLab, BarModel } from "./labs-list.ts";
import { escapeHtml as esc, svg } from "./panel-chrome.ts";

export type BarMessage =
  | { type: "addSite" }
  | { type: "lab"; lab: BarLab; courseId: string }
  | { type: "course"; id: string }
  | { type: "signIn" | "getStarted" | "trust" | "retry" | "website" };

const PLAIN = [
  "addSite",
  "signIn",
  "getStarted",
  "trust",
  "retry",
  "website",
] as const;

/** A press from the page. A lab or course that is not on screen is refused. */
export function parseBarMessage(
  raw: unknown,
  model: BarModel,
): BarMessage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { type, id } = raw as { type?: unknown; id?: unknown };
  const courses = model.kind === "courses" ? model.courses : [];
  if (type === "course") {
    const course = courses.find((c) => c.id === id);
    return course && { type, id: course.id };
  }
  if (type === "lab") {
    for (const course of courses)
      for (const lecture of course.lectures) {
        const lab = lecture.labs.find((l) => l.assignmentId === id);
        if (lab) return { type, lab, courseId: course.id };
      }
    return undefined;
  }
  const plain = PLAIN.find((p) => p === type);
  return plain && { type: plain };
}

/** The page's own word on its width, sent as it loads and with every change. */
export function parseBarSize(raw: unknown): Size | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { type, width, windowWidth } = raw as Record<string, unknown>;
  return type === "size" &&
    Number.isFinite(width) &&
    Number.isFinite(windowWidth)
    ? { width: width as number, windowWidth: windowWidth as number }
    : undefined;
}

const labRow = (lab: BarLab) =>
  `<button type="button" class="row" data-type="lab" data-id="${esc(lab.assignmentId)}"${lab.here ? ' aria-current="true"' : ""}>${svg(lab.done ? "pass" : "flask", 22, lab.done ? "done" : "flask")}<span>${esc(lab.title)}<span class="vh">${lab.done ? ", done" : ", to do"}</span>${lab.online ? '<small class="web">Opens on the website</small>' : ""}</span>${lab.here ? "<small>You&#39;re here</small>" : ""}</button>`;

const courseBlock = (course: BarCourse) =>
  `<section><button type="button" class="row course" data-type="course" data-id="${esc(course.id)}" aria-expanded="${course.open}">${svg("down", 16)}<span>${esc(course.title)}</span><small>${course.done} of ${course.total}<span class="vh"> done</span></small></button>${
    course.open
      ? course.lectures
          .map(
            (lecture) =>
              `<div class="lec"><h3>${esc(lecture.title)}</h3>${lecture.labs.map(labRow).join("")}</div>`,
          )
          .join("")
      : ""
  }</section>`;

const press = (type: BarMessage["type"], words: string, main = false) =>
  `<button type="button" class="btn${main ? " white" : ""}" data-type="${type}">${words}</button>`;

const say = (words: string, ...buttons: string[]) =>
  `<div class="say"><p>${esc(words)}</p>${buttons.join("")}</div>`;

function body(model: BarModel, name: string): string {
  switch (model.kind) {
    case "loading":
      return say("Loading your labs…");
    case "signedOut":
      return say(
        "Sign in to see your labs.",
        press("signIn", "Sign in", true),
        press("getStarted", "Get started"),
      );
    case "paused":
      return say(
        `${name} is paused because this folder is not trusted yet. Trust it if you made it, or know who did.`,
        press("trust", "Trust this folder", true),
      );
    case "noSite":
      return say(
        "Add your site to see your labs.",
        press("addSite", "Add a site", true),
      );
    case "error":
      return say(model.text, press("retry", "Try again"));
    case "courses": {
      const failed = model.failed.map(
        (c) =>
          `<section><div class="say"><h3>${esc(c.title)}</h3><p>Could not load this course.</p>${press("retry", "Try again")}</div></section>`,
      );
      const shown = [...model.courses.map(courseBlock), ...failed];
      return shown.length
        ? shown.join("")
        : say(
            "No labs are open to you yet.",
            press("website", "See courses on the website"),
          );
    }
  }
}

const CSS = `
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#4a4a50 transparent}
:root{--text:#f4f4f5;--sec:#d8d8dc;--muted:#a4a4aa;--panel:#111113;--quiet:#29292d;--sel:#303034;--pass:#34c38f;--now:#f1be4b;--lab:#5bb4f0;color-scheme:dark}
html,body{height:100%;margin:0;padding:0}
body{display:flex;flex-direction:column;overflow:hidden;background:var(--panel);color:var(--text);font:400 16px/1.55 Manrope,"Segoe UI",system-ui,sans-serif}
button{font:inherit;color:inherit;border:0;cursor:pointer}
:focus-visible{outline:2px solid #f4f4f5;outline-offset:2px}
.mouse :focus-visible{outline:0}
h2,h3,p{margin:0;padding:0}
svg{flex:none}
header{flex:none;padding:14px 12px 6px 22px}
h2{font-size:22px;font-weight:700;letter-spacing:-.02em;color:var(--text)}
.list{flex:1;min-height:0;overflow:auto;padding:4px 10px 20px;display:flex;flex-direction:column;gap:14px}
section,.lec{display:flex;flex-direction:column;gap:2px}
.lec{padding-bottom:10px}
.lec h3{padding:8px 12px 4px;font-size:14.5px;line-height:1.4;font-weight:600;color:var(--muted)}
.row{width:100%;min-height:48px;border-radius:10px;padding:8px 12px;background:none;color:var(--sec);font-weight:500;line-height:1.35;text-align:left;display:flex;align-items:center;gap:12px}
.row>span{flex:1;min-width:0;overflow-wrap:anywhere}
.row:hover,.row[aria-current]{background:var(--sel);color:#fff}
.row[aria-current]{font-weight:700}
small{font-size:14px;font-weight:600;color:var(--now);white-space:nowrap}
.web{display:block;font-weight:500;color:var(--muted);white-space:normal}
.done{color:var(--pass)}
.flask{color:var(--lab)}
[aria-current] .flask{color:var(--now)}
.course{min-height:54px;font-size:17px;font-weight:700;color:var(--text)}
.course small,.course svg{color:var(--muted)}
.course[aria-expanded=false] svg{transform:rotate(-90deg)}
.say{display:flex;flex-direction:column;gap:14px;padding:4px 12px}
.say p{color:var(--sec);overflow-wrap:anywhere}
.say h3{font-size:17px}
.btn{min-height:46px;padding:0 18px;border-radius:10px;background:var(--quiet);color:var(--text);font-weight:700}
.btn:hover{background:#3a3a40}
.btn.white{background:#f4f4f5;color:#171719}
.btn.white:hover{background:#fff}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
/* A narrow list: the count goes under the name, so words stay whole. */
@media(max-width:290px){header{padding-left:14px}.list{padding-inline:4px}.row{flex-wrap:wrap;gap:2px 8px;padding-inline:10px}.row>span{flex-basis:calc(100% - 34px)}.row>small{flex-basis:100%;padding-left:30px}.course>small{padding-left:24px}.lec h3{padding-inline:10px}}
body.vscode-high-contrast button,body.vscode-high-contrast .say{border:1px solid #fff}
`;

// Every change is a new page, so it keeps its own place: scroll, keyboard, and which lab was "here".
const SCRIPT = `const vs=acquireVsCodeApi();
const size=()=>vs.postMessage({type:"size",width:innerWidth,windowWidth:outerWidth});
addEventListener("resize",size);
size();
const kept=vs.getState()||{};
const now=Object.assign({},kept);
const save=o=>vs.setState(Object.assign(now,o));
const list=document.querySelector(".list");
const key=b=>b.dataset.type+" "+(b.dataset.id||"");
list.scrollTop=kept.top||0;
// Another lab than on the page before: its row comes into view, once.
const here=document.querySelector("[aria-current]");
if(!here)save({here:null});
else if(here.dataset.id!==kept.here){here.scrollIntoView({block:"nearest"});save({here:here.dataset.id,top:list.scrollTop})}
list.addEventListener("scroll",()=>save({top:list.scrollTop}));
document.addEventListener("click",e=>{const b=e.target.closest("button[data-type]");if(!b)return;const m={type:b.dataset.type};if(b.dataset.id)m.id=b.dataset.id;vs.postMessage(m)});
// A new page would draw the keyboard's frame on a row that was only clicked.
const mouse=on=>{document.body.classList.toggle("mouse",on);save({mouse:on})};
if(kept.mouse)mouse(true);
document.addEventListener("pointerdown",()=>mouse(true));
document.addEventListener("keydown",()=>mouse(false));
document.addEventListener("focusin",e=>{const b=e.target.closest("button[data-type]");save({focus:b?key(b):null})});
addEventListener("blur",()=>save({focus:null}));
// The button that had the keyboard gets it back, once this page has the keyboard: never taken from the editor.
if(kept.focus){const back=()=>{const b=[...document.querySelectorAll("button[data-type]")].find(x=>key(x)===kept.focus);if(b)b.focus({preventScroll:true})};if(document.hasFocus())back();else addEventListener("focus",back,{once:true})}`;

export function barHtml(
  model: BarModel,
  page: { nonce: string; csp: string; font: string; name: string },
): string {
  const policy = `default-src 'none'; font-src ${page.csp}; style-src 'nonce-${page.nonce}'; script-src 'nonce-${page.nonce}'`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${page.nonce}">@font-face{font-family:Manrope;src:url("${page.font}") format("woff2");font-weight:200 800;font-display:swap}${CSS}</style></head>
<body>
<header><h2>My labs</h2></header>
<div class="list">${body(model, page.name)}</div>
<script nonce="${page.nonce}">${SCRIPT}</script>
</body></html>`;
}
