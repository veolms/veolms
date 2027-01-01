/**
 * The left bar's page: the learner's labs, by course and lesson, and the script
 * that swaps in each later drawing. Pure: data in, HTML text out. Every text is escaped. Sizes and colours are those of the
 * approved drawing, in every VS Code theme.
 */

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

/** Where the learner is, and what is on its way, never changes a row's size: nothing below it moves. */
const labRow = (lab: BarLab, onItsWay?: string) =>
  `<button type="button" class="row" data-type="lab" data-id="${esc(lab.assignmentId)}"${(onItsWay ? lab.assignmentId === onItsWay : lab.here) ? ' aria-current="true"' : ""}${lab.assignmentId === onItsWay ? ' aria-busy="true"' : ""}>${svg(lab.done ? "pass" : "flask", 22, lab.done ? "done" : "flask")}<span>${esc(lab.title)}<span class="vh">${lab.done ? ", done" : ", to do"}${lab.assignmentId === onItsWay ? ", opening" : ""}</span>${lab.online ? '<small class="web">Opens on the website</small>' : ""}</span></button>`;

const courseBlock = (course: BarCourse, onItsWay?: string) =>
  `<section><button type="button" class="row course" data-type="course" data-id="${esc(course.id)}" aria-expanded="${course.open}">${svg("down", 16)}<span>${esc(course.title)}</span><small>${course.done} of ${course.total}<span class="vh"> done</span></small></button>${
    course.open
      ? course.lectures
          .map(
            (lecture) =>
              `<div class="lec"><h3>${esc(lecture.title)}</h3>${lecture.labs.map((lab) => labRow(lab, onItsWay)).join("")}</div>`,
          )
          .join("")
      : ""
  }</section>`;

const press = (type: BarMessage["type"], words: string, main = false) =>
  `<button type="button" class="btn${main ? " white" : ""}" data-type="${type}">${words}</button>`;

const say = (words: string, ...buttons: string[]) =>
  `<div class="say"><p>${esc(words)}</p>${buttons.join("")}</div>`;

/** What is inside the list: a later change sends only this. */
export function barBody(
  model: BarModel,
  name: string,
  /** The lab that is being opened. */
  onItsWay?: string,
): string {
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
      const shown = [
        ...model.courses.map((course) => courseBlock(course, onItsWay)),
        ...failed,
      ];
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
.row{position:relative;width:100%;min-height:48px;border-radius:10px;padding:8px 12px;background:none;color:var(--sec);font-weight:500;line-height:1.35;text-align:left;display:flex;align-items:center;gap:12px}
.row>span{flex:1;min-width:0;overflow-wrap:anywhere}
.row:hover,.row[aria-current]{background:var(--sel);color:#fff}
/* Bold by its outline: a wider letter could push a name onto a second line. */
.row[aria-current]>span{-webkit-text-stroke:.5px}
.row[aria-busy]{cursor:progress}
.row[aria-busy]>svg{visibility:hidden}
.row[aria-busy]::before{content:"";box-sizing:border-box;position:absolute;left:12px;top:calc(50% - 11px);width:22px;height:22px;border:3px solid #6b6b73;border-top-color:var(--now);border-radius:50%;animation:turn .8s linear infinite}
@keyframes turn{to{transform:rotate(1turn)}}
@media(prefers-reduced-motion:reduce){.row[aria-busy]::before{animation-duration:4s}}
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
@media(max-width:290px){header{padding-left:14px}.list{padding-inline:4px}.row{flex-wrap:wrap;gap:2px 8px;padding-inline:10px}.row[aria-busy]::before{left:10px}.row>span{flex-basis:calc(100% - 34px)}.row>small{flex-basis:100%;padding-left:30px}.course>small{padding-left:24px}.lec h3{padding-inline:10px}}
body.vscode-high-contrast button,body.vscode-high-contrast .say{border:1px solid #fff}
body.vscode-high-contrast .row[aria-current]{border-color:var(--now)}
`;

// One page: a draw swaps the list's inside. VS Code may make the page again, so its place is kept too:
// scroll, keyboard, and which lab was "here".
const SCRIPT = `const vs=acquireVsCodeApi();
const now=Object.assign({},vs.getState()||{});
const save=o=>vs.setState(Object.assign(now,o));
const list=document.querySelector(".list");
const key=b=>b.dataset.type+" "+(b.dataset.id||"");
const all=()=>[...document.querySelectorAll("button[data-type]")];
// The scroll place is kept. Another lab than before: its row comes into view, once it is open.
// One pressed here is in view already, and one that could not be opened moves nothing.
function place(){
list.scrollTop=now.top||0;
const here=document.querySelector("[aria-current]");
if(!here)save({here:null,pressed:null});
else if(here.hasAttribute("aria-busy"))return;
else if(here.dataset.id!==now.here){if(here.dataset.id!==now.pressed)here.scrollIntoView({block:"nearest"});save({here:here.dataset.id,pressed:null,top:list.scrollTop})}
else if(now.pressed)save({pressed:null});
}
const back=k=>{const b=all().find(x=>key(x)===k);if(b)b.focus({preventScroll:true})};
place();
// A list with nothing to press (loading) scrolls to its top by itself: that is not the learner's place.
list.addEventListener("scroll",()=>{if(all().length)save({top:list.scrollTop})});
addEventListener("message",e=>{const m=e.data;if(!m||m.type!=="draw")return;
const had=now.focus;
list.innerHTML=m.html;
place();
// The same row keeps the keyboard, only in a page that has it: never taken from the editor.
if(had&&document.hasFocus())back(had)});
// A row answers at once; the host draws again when the lab is open, or could not be.
function opening(b){
all().forEach(x=>{if(x.dataset.type==="lab"){x.removeAttribute("aria-current");x.removeAttribute("aria-busy")}});
b.setAttribute("aria-current","true");
b.setAttribute("aria-busy","true");
save({pressed:b.dataset.id});
}
document.addEventListener("click",e=>{const b=e.target.closest("button[data-type]");if(!b)return;const m={type:b.dataset.type};if(b.dataset.id)m.id=b.dataset.id;if(m.type==="lab")opening(b);vs.postMessage(m)});
// A drawing would put the keyboard's frame on a row that was only clicked.
const mouse=on=>{document.body.classList.toggle("mouse",on);save({mouse:on})};
if(now.mouse)mouse(true);
document.addEventListener("pointerdown",()=>mouse(true));
document.addEventListener("keydown",()=>mouse(false));
document.addEventListener("focusin",e=>{const b=e.target.closest("button[data-type]");save({focus:b?key(b):null})});
addEventListener("blur",()=>save({focus:null}));
// A page made again gives the button that had the keyboard it back, once the page has the keyboard.
if(now.focus){if(document.hasFocus())back(now.focus);else addEventListener("focus",()=>back(now.focus),{once:true})}
vs.postMessage({type:"ready"});`;

export function barHtml(
  model: BarModel,
  page: { nonce: string; csp: string; font: string; name: string },
  onItsWay?: string,
): string {
  const policy = `default-src 'none'; font-src ${page.csp}; style-src 'nonce-${page.nonce}'; script-src 'nonce-${page.nonce}'`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${page.nonce}">@font-face{font-family:Manrope;src:url("${page.font}") format("woff2");font-weight:200 800;font-display:swap}${CSS}</style></head>
<body>
<header><h2>My labs</h2></header>
<div class="list">${barBody(model, page.name, onItsWay)}</div>
<script nonce="${page.nonce}">${SCRIPT}</script>
</body></html>`;
}
