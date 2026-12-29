/**
 * The lab view's page: a shell that is set once, the script that puts each
 * drawing from lab-html.ts into it without losing the learner's place, and the
 * check of what that script sends back.
 */

import { LAB_CSS } from "./lab-css.ts";
import { ASK_LIMIT } from "./clues-html.ts";
import {
  parseRequestInput,
  parseTyped,
  type RequestInput,
} from "./request-box.ts";

/**
 * Presses that take a moment. The page shows each as taken until the next draw, so the
 * extension owes every one a draw. The words stand in the button meanwhile; "" keeps its own.
 */
export const WAITS: Record<string, string> = {
  run: "Checking",
  continue: "Opening…",
  prev: "",
  next: "",
  answer: "Opening…",
  ask: "Opening…",
  clue: "Opening…",
  clues: "Loading…",
  replies: "Loading…",
  reply: "Sending…",
  compare: "Opening…",
  restore: "Putting it back…",
  askSend: "Posting…",
  send: "",
};

/**
 * What VS Code keeps for the page (`now`) is where the learner is on one lab;
 * only the divider's place goes on to the next.
 */
const SCRIPT = `const vs=acquireVsCodeApi();
const app=document.getElementById("app");
const said=document.getElementById("say");
const now=Object.assign({lab:"",tab:"task",open:[],scroll:{},run:"",say:"",reply:"",pick:"",told:""},vs.getState()||{});
const save=o=>vs.setState(Object.assign(now,o));
const post=m=>vs.postMessage(m);
const q=i=>document.getElementById(i);
const one=s=>app.querySelector(s);
const all=s=>[...app.querySelectorAll(s)];
const BOXES=["askText","path","body","code"];
// The button that is to have the keyboard back once it can be pressed again.
let waiting=null,drag=null,sent=false;
const keep=()=>all("[data-pane]").forEach(p=>{if(!p.hidden)now.scroll[p.dataset.pane]=p.scrollTop});
function split(){
const sash=one("[data-sash]");if(!sash)return;
let share=now.share;
if(share){q("top").style.flexGrow=share;q("low").style.flexGrow=1-share}
else share=now.tab==="server"?.8:.5;
sash.setAttribute("aria-valuenow",String(Math.round(share*100)));
}
function show(){
const tab=one('[data-pane="'+now.tab+'"]')?now.tab:"task";
now.tab=tab;
all("[data-tab]").forEach(b=>{if(b.hasAttribute("aria-pressed"))b.setAttribute("aria-pressed",String(b.dataset.tab===tab))});
one('[data-tab][aria-pressed="true"]').scrollIntoView({block:"nearest",inline:"nearest"});
all("[data-pane]").forEach(p=>{const name=p.dataset.pane;if(name!=="results")p.hidden=name!==tab;if(!p.hidden)p.scrollTop=now.scroll[name]||0});
split();
load();
}
// What is read from the site only once it is on screen: the extension is asked for it then.
const load=()=>all("[data-wait]").forEach(w=>{if(!w.closest("[hidden]"))post({type:"load",id:w.dataset.wait})});
function open(b,on){
b.setAttribute("aria-expanded",String(on));
(q(b.getAttribute("aria-controls"))||b.nextElementSibling).hidden=!on;
save({open:now.open.filter(k=>k!==b.dataset.open).concat(on?[b.dataset.open]:[])});
}
// The check whose values are on screen.
function pick(i){
all("[data-pick]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.pick===i)));
all("[data-look]").forEach(l=>{l.hidden=l.dataset.look!==i});
}
function keyOf(el){
if(el.id)return "#"+el.id;
const d=el.dataset;
if(d.type)return '[data-type="'+d.type+'"]'+(d.n?'[data-n="'+d.n+'"]':"")+(d.id?'[data-id="'+d.id+'"]':"");
if(d.open)return '[data-open="'+d.open+'"]';
if(d.pick)return '[data-pick="'+d.pick+'"]';
if(d.method)return '[data-method="'+d.method+'"]';
if(d.tab)return '[data-tab="'+d.tab+'"]'+(el.hasAttribute("aria-pressed")?"[aria-pressed]":"."+el.className.split(" ").join("."));
if(d.sash)return "[data-sash]";
// A box that scrolls by itself, or the pane it is in.
const p=el.closest("[data-pane]");return p?'[data-pane="'+p.dataset.pane+'"]':null;
}
// What had the keyboard last.
let left=null;
// Gone (or on a tab now hidden), Run takes its place. This is also the window.focus() VS Code calls, with no
// name, to hand the page the keyboard: it goes where it was, so typing goes on in the same box.
function focus(want){
const at=want||left;let el=at&&one(at);
// Gone from Help, its tab does: the next Enter must not run the code.
if(!el||el.closest("[hidden]"))el=/data-type="(clues|replies)"/.test(at)&&one('[data-tab="help"][aria-pressed]')||q("run");
if(!el)return;
if(!el.disabled)return el.focus({preventScroll:true});
// Busy: the page holds the keyboard until the button can have it again.
if(!document.hasFocus()){document.body.tabIndex=-1;document.body.focus({preventScroll:true})}
waiting=keyOf(el);
}
function draw(lab,html,tab){
const same=lab===now.lab;
// Only a page that has the keyboard gives it to anything: never taken from the editor.
const has=same&&document.hasFocus();
const at=has&&document.activeElement!==document.body?document.activeElement:null;
// What is being typed is newer than what the extension drew from.
// A reply on its way is not: it is gone from its box once it is sent.
const typed=at&&!at.readOnly&&(BOXES.includes(at.id)||at.id.startsWith("reply-"))?{id:at.id,value:at.value,from:at.selectionStart,to:at.selectionEnd}:null;
const want=at?keyOf(at):has?waiting:null;
const drawn=same&&!!one("#stack"),asking=q("askPage")&&q("askPage").dataset.from;
// These scroll by themselves, and are made anew too.
const scrolled=same?["stack","askPage","askText","body","code","reply"].map(i=>q(i)).filter(Boolean).concat(all("textarea.words[id^=reply-]")).map(el=>[el.id,el.scrollTop,el.id==="reply"?el.textContent:"",el.style.height]):[];
// These have no name of their own: the one with the same words is the same one.
const lists=same?all(".out").filter(el=>!el.id&&el.scrollTop).map(el=>[el.textContent,el.scrollTop]):[];
if(same)keep();else save({lab,tab:"task",open:[],scroll:{},run:"",say:"",reply:"",pick:"",told:""});
app.innerHTML=html;
// A box dragged taller stays so; set before anything is scrolled by its size.
scrolled.forEach(([i,,,height])=>{const el=q(i);if(el&&height)el.style.height=height});
// The question to the class has the page to itself: the lab's place is kept for when it is back.
const onLab=!!one("#stack");
const low=one("[data-run]"),server=one("[data-reply]");
const run=low?low.dataset.run:"",say=low?low.dataset.say:"",reply=server?server.dataset.reply:"",told=one("[data-told]")?one("[data-told]").dataset.told:"";
if(same&&run&&run!==now.run){
// A new run or result. A box being typed in is not taken away for it.
if(!typed||!q(typed.id))now.tab="task";
now.scroll.results=0;
now.pick="";
}
if(tab)now.tab=tab;
if(now.pick&&one('[data-pick="'+now.pick+'"]'))pick(now.pick);
all("[data-open]").forEach(b=>{if(now.open.includes(b.dataset.open))open(b,true)});
if(onLab)show();
if(typed){const box=q(typed.id);if(box){box.value=typed.value;box.setSelectionRange(typed.from,typed.to)}}
waiting=null;
if(want)focus(want);
if(drawn&&!onLab&&q("askText")&&document.hasFocus())q("askText").focus();
if(asking&&!q("askText")&&has)focus(onLab?'[data-type="'+asking+'"]':'[data-type="askOpen"]');
// A reply that has just arrived starts at its top.
scrolled.forEach(([i,top,text])=>{const el=q(i);if(el&&(i!=="reply"||el.textContent===text))el.scrollTop=top});
lists.forEach(([text,top])=>{const el=all(".out").find(o=>!o.id&&o.textContent===text);if(el)el.scrollTop=top});
if(same){
if(say!==now.say)said.textContent=say;
// The same answer again is an answer too, once it is in.
const fresh=sent&&reply&&!q("send").disabled;
if(reply!==now.reply||fresh){said.textContent=reply;const r=q("result");if(reply&&r)r.scrollIntoView({block:"nearest"})}
if(fresh)sent=false;
if(told&&told!==now.told)said.textContent=told.slice(told.indexOf(" ")+1);
}
save(onLab?{run,say,reply,told}:{});
}
const toTask=()=>{keep();now.tab="task";now.scroll.results=0;show();save({})};
// Which boxes there are depends on the lab.
const input=()=>{
const way=one('[data-method][aria-pressed="true"]'),code=q("code");
const i={method:way?way.dataset.method:"GET",path:q("path")?q("path").value:"/",body:q("body")?q("body").value:""};
return code?Object.assign(i,{text:code.value}):i;
};
const send=()=>{
const b=q("send");if(!b||b.disabled||!busy(b))return;
const i=input();i.path=i.path.trim();
// A pasted full address stays as typed, so it is refused and not sent as a path.
if(!i.path.startsWith("/")&&!/^[^/?]*:/.test(i.path))i.path="/"+i.path;
sent=true;post({type:"send",input:i});
};
const heights=()=>[q("top").getBoundingClientRect().height,q("low").getBoundingClientRect().height];
function resize(by,from){
const sum=from[0]+from[1];if(!sum)return;
save({share:Math.min(.8,Math.max(.2,(from[0]+by)/sum))});split();
}
// These take a moment: the press shows at once, until the next draw, which always comes. False: one is on its way.
const WAIT=${JSON.stringify(WAITS)};
function busy(b){
const go=["run","continue","prev","next"];
if(all("[aria-busy]").some(x=>x===b||go.includes(b.dataset.type)&&go.includes(x.dataset.type)))return false;
b.setAttribute("aria-busy","true");
const words=WAIT[b.dataset.type];if(words)(b.querySelector("span")||b).textContent=words;
return true;
}
document.addEventListener("click",e=>{
const b=e.target.closest("button");if(!b||b.disabled)return;
const d=b.dataset;
if(b.id==="send")send();
else if(d.pick){pick(d.pick);save({pick:d.pick})}
else if(d.method){
all("[data-method]").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));
if(q("body"))q("body").parentElement.hidden=d.method!=="POST";
post({type:"draft",input:input()});
}
else if(d.tab){
keep();now.tab=d.tab;
const hint=!b.hasAttribute("aria-pressed");
// A hint button (not a tab) opens Help at its top.
if(hint)now.scroll[d.tab]=0;
show();save({});
// Opened again, it may have new clues.
if(d.tab==="help"&&one(".clues")&&!one('[data-wait="clues"]'))post({type:"load",id:"clues"});
// The keyboard goes to the tab it opened, so the press is noticed.
if(hint)one('[data-tab="'+d.tab+'"][aria-pressed]').focus({preventScroll:true});
}else if(d.open){
const on=b.getAttribute("aria-expanded")!=="true";open(b,on);load();
// Replies read before are read again: an answer may have come.
if(on&&d.replies&&!q(d.open).querySelector("[data-wait]"))post({type:"load",id:d.replies});
}
else if(d.type){
if(WAIT[d.type]!==undefined&&!busy(b))return;
if(d.type==="run")toTask();
const m={type:d.type};if(d.n)m.n=Number(d.n);if(d.id)m.id=d.id;
if(d.type==="reply")q("reply-"+d.id).readOnly=true;
post(m);
}
});
document.addEventListener("input",e=>{
const id=e.target.id;
if(id==="askText")post({type:"askText",text:e.target.value});
else if(id.startsWith("reply-"))post({type:"replyText",id:id.slice(6),text:e.target.value});
else if(id==="askCode")post({type:"askCode",on:e.target.checked});
else if(id==="path"||id==="body"||id==="code")post({type:"draft",input:input()});
});
document.addEventListener("keydown",e=>{
const t=e.target,mod=e.ctrlKey||e.metaKey;
if(t.dataset.sash&&(e.key==="ArrowUp"||e.key==="ArrowDown")){e.preventDefault();resize(e.key==="ArrowDown"?24:-24,heights());return}
if(e.key!=="Enter")return;
// Ctrl+Enter in a box must not reach VS Code, where it would run the check.
const stop=()=>{e.preventDefault();e.stopPropagation()};
if(t.id==="askText"){if(mod){stop();const b=one('[data-type="askSend"]');if(b&&!b.disabled&&busy(b))post({type:"askSend"})}return}
if(t.id.startsWith("reply-")){if(mod){stop();one('[data-type="reply"][data-id="'+t.id.slice(6)+'"]').click()}return}
if(t.id==="path"||(t.id==="code"&&t.tagName==="INPUT")||(mod&&(t.id==="body"||t.id==="code"||t.dataset.method))){stop();send();return}
const r=q("run");
if(!mod||!r||r.disabled)return;
stop();if(!busy(r))return;
toTask();post({type:"run"});
});
document.addEventListener("scroll",e=>{const d=e.target.dataset;if(d&&d.pane){now.scroll[d.pane]=e.target.scrollTop;save({})}},true);
document.addEventListener("pointerdown",e=>{const s=e.target.closest("[data-sash]");if(!s)return;e.preventDefault();s.setPointerCapture(e.pointerId);drag={y:e.clientY,from:heights()}});
document.addEventListener("pointermove",e=>{if(!drag)return;if(!e.buttons){drag=null;return}resize(e.clientY-drag.y,drag.from)});
document.addEventListener("pointerup",()=>{drag=null});
document.addEventListener("focusin",e=>{waiting=null;left=keyOf(e.target)});
window.addEventListener("blur",()=>{waiting=null});
window.addEventListener("message",e=>{const m=e.data;if(m&&m.type==="draw")draw(m.lab,m.html,m.tab)});
const size=()=>post({type:"size",width:window.innerWidth,windowWidth:window.outerWidth});
window.addEventListener("resize",size);
size();
post({type:"ready"});`;

export function labShell(page: {
  nonce: string;
  csp: string;
  font: string;
}): string {
  const policy = `default-src 'none'; font-src ${page.csp}; style-src 'nonce-${page.nonce}'; script-src 'nonce-${page.nonce}'`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${page.nonce}">@font-face{font-family:Manrope;src:url("${page.font}") format("woff2");font-weight:200 800;font-display:swap}${LAB_CSS}</style></head>
<body><div id="app"></div><p id="say" class="sr" aria-live="polite"></p>
<script nonce="${page.nonce}">${SCRIPT}</script>
</body></html>`;
}

const PLAIN = [
  "ready",
  "labs",
  "prev",
  "next",
  "continue",
  "run",
  "task",
  "back",
  "sides",
  "answer",
  "link",
  "tipClose",
  "serverStop",
  "ask",
  "clue",
  "clues",
  "askSend",
  "askClose",
  "askOpen",
] as const;

const OF_A_CLUE = ["load", "replies", "like", "reply"] as const;

export type LabMessage =
  | { type: (typeof PLAIN)[number] }
  /** The post as typed, kept so a redraw does not lose it. */
  | { type: "askText"; text: string }
  /** One clue: its replies are to be read, it helped, or a reply goes out. "load" has "clues" for the list itself. */
  | { type: (typeof OF_A_CLUE)[number]; id: string }
  /** The reply as typed, kept so a redraw does not lose it. */
  | { type: "replyText"; id: string; text: string }
  /** The "Add my code" box. */
  | { type: "askCode"; on: boolean }
  /** "jump" names a row by its place in the list, the others a try by its number. */
  | { type: "jump" | "restore" | "compare"; n: number }
  /** "draft" is what is typed in the request boxes, kept so a redraw does not lose it. */
  | { type: "send"; input: RequestInput }
  | { type: "draft"; input: RequestInput; open?: boolean }
  /** A send that cannot be made (bad path, too much text): the panel says why. */
  | { type: "refused" }
  | { type: "size"; width: number; windowWidth: number };

/** A message from the page, or undefined when it is not one we sent (or names a try or a row that does not exist). */
export function parseLabMessage(
  m: unknown,
  knownAttempts: number[],
  rows: number,
): LabMessage | undefined {
  if (typeof m !== "object" || m === null) return undefined;
  const { type, n, id, input, open, text, on, width, windowWidth } = m as {
    type?: unknown;
    id?: unknown;
    width?: unknown;
    windowWidth?: unknown;
    text?: unknown;
    on?: unknown;
    n?: unknown;
    input?: unknown;
    open?: unknown;
  };
  if (type === "send") {
    const parsed = parseRequestInput(input);
    return parsed ? { type, input: parsed } : { type: "refused" };
  }
  if (type === "draft") {
    const typed = parseTyped(input);
    return (
      typed && {
        type,
        input: typed,
        ...(typeof open === "boolean" ? { open } : {}),
      }
    );
  }
  const plain = PLAIN.find((p) => p === type);
  if (plain) return { type: plain };
  if (type === "size")
    return Number.isFinite(width) && Number.isFinite(windowWidth)
      ? { type, width: width as number, windowWidth: windowWidth as number }
      : undefined;
  if (type === "askCode")
    return typeof on === "boolean" ? { type, on } : undefined;
  const words = typeof text === "string" && text.length <= ASK_LIMIT;
  if (type === "askText") return words ? { type, text } : undefined;
  // An id that is not on screen is for the clues to leave alone.
  if (typeof id === "string") {
    const about = OF_A_CLUE.find((t) => t === type);
    if (about) return { type: about, id };
    if (type === "replyText" && words) return { type, id, text };
  }
  if (!Number.isInteger(n)) return undefined;
  if (type === "jump" && (n as number) >= 0 && (n as number) < rows)
    return { type, n: n as number };
  if (
    (type === "restore" || type === "compare") &&
    knownAttempts.includes(n as number)
  )
    return { type, n: n as number };
  return undefined;
}
