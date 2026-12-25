/**
 * A page on which a person marks a few drafts without knowing how each was
 * made. The key to that stays in a file of its own.
 */
import { randomInt } from "node:crypto";

import { readDraft, withoutTimes } from "./drafts.ts";
import type { Entry } from "./run.ts";
import type { Kind } from "./ways.ts";

export interface Paper {
  /** What the page calls it. */
  code: string;
  /** The run it comes from: never on the page. */
  id: string;
  title: string;
  kind: Kind;
  input: Record<string, unknown>;
}

export interface Sample {
  /** Which page it is: another one may use the same codes. */
  page: string;
  papers: Paper[];
}

const LETTERS = [..."ABCDEFGHJKLMNPRSTUVWXYZ"];

function mixed<Item>(items: readonly Item[]): Item[] {
  const left = [...items];
  return items.map(() => left.splice(randomInt(left.length), 1)[0]!);
}

/** For each kind some lectures that every way wrote up; its drafts mixed. */
export function samplePapers(
  entries: readonly Entry[],
  lecturesPerKind: number,
): Sample {
  const kinds = [...new Set(entries.map((entry) => entry.kind))];
  const chosen = kinds.flatMap((kind) => {
    const ways = new Set(
      entries.filter((entry) => entry.kind === kind).map((entry) => entry.way),
    );
    const drafts = entries.filter(
      (entry, index) =>
        entry.kind === kind &&
        entry.worthADraft &&
        entry.input &&
        // With two transcripts: the first.
        entries.findIndex(
          (one) =>
            one.caseId === entry.caseId &&
            one.kind === kind &&
            one.way === entry.way,
        ) === index,
    );
    const lectures = [...new Set(drafts.map((entry) => entry.caseId))]
      .map((caseId) => drafts.filter((entry) => entry.caseId === caseId))
      .filter((all) => all.length === ways.size);
    return mixed(lectures).slice(0, lecturesPerKind).flatMap(mixed);
  });
  const codes = mixed(
    LETTERS.flatMap((letter) =>
      [2, 3, 4, 5, 6, 7, 8, 9].map((digit) => `${letter}${digit}`),
    ),
  );
  return {
    page: mixed(LETTERS).slice(0, 4).join(""),
    papers: chosen.map(({ id, title, kind, input }, index) => ({
      code: codes[index]!,
      ...{ id, title, kind, input: input! },
    })),
  };
}

/** The marks that were sent back: `K7 3 what is wrong with it` on a line. */
export function readMarks(
  text: string,
  { page, papers }: Sample,
): Record<string, number> {
  const name = /^\s*Page (\w+)/mu.exec(text)?.[1];
  if (name !== page)
    throw new Error(
      `These marks are of another page (${name ?? "no name"}); this one is ${page}.`,
    );
  const marks: Record<string, number> = {};
  for (const line of text.split("\n")) {
    const found = /^\s*([a-z]\d+)\b[\s:]*(.*)$/iu.exec(line);
    if (!found) continue;
    const code = found[1]!.toUpperCase();
    const paper = papers.find((one) => one.code === code);
    if (!paper) throw new Error(`There is no draft ${code} on the page.`);
    const mark = /^[1-4](?!\d)/u.exec(found[2]!)?.[0];
    if (!mark) throw new Error(`There is no mark from 1 to 4 for ${code}.`);
    marks[paper.id] = Number(mark);
  }
  if (Object.keys(marks).length === 0)
    throw new Error("There are no marks in it.");
  return marks;
}

const escaped = (text: string) =>
  text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;");

const inline = (text: string) =>
  // A time would give away who read the transcript.
  escaped(withoutTimes(text))
    .split(/(`[^`]+`)/u)
    .map((part) =>
      part.startsWith("`") && part.length > 2
        ? `<code>${part.slice(1, -1)}</code>`
        : part
            .replace(/\*\*(.+?)\*\*/gu, "<strong>$1</strong>")
            .replace(/\\([^\w\s])/gu, "$1"),
    )
    .join("");

/** The little Markdown that drafts use; anything else stays as typed. */
function shown(markdown: string): string {
  return markdown
    .split(/(^```[^\n]*\n.*?^```[^\S\n]*$)/gmsu)
    .map((piece) => {
      const code = /^```[^\n]*\n(.*?)\n?```\s*$/su.exec(piece);
      if (code) return `<pre>${escaped(code[1]!)}</pre>`;
      return piece
        .split(/\n{2,}/u)
        .filter((block) => block.trim())
        .map((block) => {
          const heading = /^#+ (.*)$/su.exec(block.trim());
          if (heading) return `<h3>${inline(heading[1]!)}</h3>`;
          const lines = block.trim().split("\n");
          if (lines.every((line) => /^\s*(?:[-*]|\d+\.) /u.test(line))) {
            const tag = /^\s*\d/u.test(lines[0]!) ? "ol" : "ul";
            return `<${tag}>${lines.map((line) => `<li>${inline(line.replace(/^\s*(?:[-*]|\d+\.) /u, ""))}</li>`).join("")}</${tag}>`;
          }
          return `<p>${lines.map(inline).join("<br>")}</p>`;
        })
        .join("");
    })
    .join("");
}

function body({ kind, input }: Paper): string {
  const draft = readDraft(kind, input);
  if (!draft.questions) return shown(draft.text);
  return `<ol class="questions">${draft.questions
    .map(
      (one) =>
        `<li>${shown(one.prompt)}<ul class="options">${one.options
          .map((option) =>
            option.isCorrect
              ? `<li class="right">${inline(option.text)} <span>right answer</span></li>`
              : `<li>${inline(option.text)}</li>`,
          )
          .join(
            "",
          )}</ul>${one.explanation ? `<div class="explains">${shown(one.explanation)}</div>` : ""}</li>`,
    )
    .join("")}</ol>`;
}

const KIND = { quiz: "Quiz", note: "Notes", lab: "Coding lab" };
const MARKS = ["Bin it", "Rework it", "Small fixes", "Publish it"];

const STYLE = `
:root{color-scheme:light;--canvas:#edf0ef;--surface:#fff;--sunk:#f1f2f1;--track:#cfd5d2;--text:#1c1f1d;--soft:#464b48;--muted:#5d655f;--button:#1c1f1d;--on-button:#fff;--green:#16803b;--m1:#c0263e;--m2:#b45f06;--m3:#2a6fb0;--m4:#16803b}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--canvas:#181a1b;--surface:#222425;--sunk:#2b2d2e;--track:#45494b;--text:#f6f6f4;--soft:#d4d5d2;--muted:#a3a7a4;--button:#f6f6f4;--on-button:#181a1b;--green:#4fc06d;--m1:#f0647a;--m2:#e79a3c;--m3:#6cabe6;--m4:#4fc06d}}
*{box-sizing:border-box}
body{margin:0;background:var(--canvas);color:var(--text);font:1.0625rem/1.55 Inter,ui-sans-serif,system-ui,sans-serif;padding-bottom:11rem}
main,header,.bar>div{max-width:44rem;margin:0 auto;padding-inline:1rem}
header{padding-top:1.25rem}
header h1{font-size:1.0625rem;font-weight:600;margin:0 0 .25rem;display:flex;justify-content:space-between;gap:1rem}
#place{color:var(--muted);font-weight:400;white-space:nowrap}
header p{margin:0;color:var(--muted);font-size:.9375rem}
nav{display:flex;gap:4px;margin:1rem 0}
nav button{flex:1;min-width:0;height:2.75rem;padding:0;border:0;background:none;cursor:pointer;display:grid;align-items:center}
nav i{display:block;height:8px;border-radius:4px;background:var(--track)}
nav [aria-current] i{height:18px;box-shadow:0 0 0 2px var(--canvas),0 0 0 4px var(--text)}
[data-mark="1"] i{background:var(--m1)}[data-mark="2"] i{background:var(--m2)}[data-mark="3"] i{background:var(--m3)}[data-mark="4"] i{background:var(--m4)}
article{background:var(--surface);border-radius:14px;padding:1.25rem 1.125rem 1.5rem}
article h2{font-size:1.5rem;line-height:1.25;letter-spacing:-.01em;margin:0 0 .25rem;text-wrap:balance}
article .what{margin:0 0 1.25rem;color:var(--muted);font-size:.9375rem}
article h3{font-size:1.125rem;margin:1.75rem 0 .5rem}
p{margin:.625rem 0}
.questions{padding:0;margin:0;list-style:none;counter-reset:q}
.questions>li{counter-increment:q;padding-block:1.25rem;border-top:1px solid var(--track)}
.questions>li>p:first-child{font-weight:600;margin-top:0}
.questions>li>p:first-child::before{content:counter(q) ". "}
.options{list-style:none;padding:0;margin:.75rem 0;display:grid;gap:.375rem}
.options li{background:var(--sunk);border-radius:8px;padding:.5rem .75rem;overflow-wrap:anywhere}
.options code{background:none;padding:0}
.options .right{box-shadow:inset 3px 0 var(--green);font-weight:600}
.options span{color:var(--green);font-size:.875rem;font-weight:600;white-space:nowrap}
.explains{color:var(--soft);font-size:1rem}
pre{background:var(--sunk);border-radius:8px;padding:.75rem;white-space:pre-wrap;overflow-wrap:anywhere;font:.875rem/1.5 ui-monospace,Menlo,Consolas,monospace}
code{font:.9em ui-monospace,Menlo,Consolas,monospace;background:var(--sunk);border-radius:4px;padding:.1em .3em;overflow-wrap:anywhere}
.bar{position:fixed;inset:auto 0 0;background:var(--surface);box-shadow:0 -1px var(--track);padding:.75rem 0 max(.75rem,env(safe-area-inset-bottom))}
.marks{display:grid;grid-template-columns:repeat(4,1fr);gap:.375rem}
.marks button{min-height:3.25rem;border:0;border-radius:10px;background:var(--sunk);color:var(--text);font:inherit;font-size:.9375rem;font-weight:600;line-height:1.15;cursor:pointer;padding:.25rem;box-shadow:inset 0 -4px var(--tone)}
.marks button[aria-pressed="true"]{background:var(--button);color:var(--on-button)}
input,textarea{width:100%;border:1px solid var(--muted);border-radius:10px;background:var(--canvas);color:var(--text);font:inherit;padding:.625rem .75rem}
.bar input{margin-bottom:.5rem}
.next{border:0;border-radius:10px;background:var(--button);color:var(--on-button);font:inherit;font-weight:600;min-height:3rem;padding:0 1.25rem;cursor:pointer}
:focus-visible{outline:3px solid var(--m3);outline-offset:2px}
[hidden]{display:none!important}
`;

const SCRIPT = `
const papers=[...document.querySelectorAll("article[data-code]")],bars=[...document.querySelectorAll("nav button")],
end=document.querySelector("#end"),bar=document.querySelector(".bar"),word=document.querySelector("#word"),
place=document.querySelector("#place"),sum=document.querySelector("#sum"),left=document.querySelector("#left"),
page=document.querySelector("main").dataset.page,key="marks-"+page;
let kept={};try{kept=JSON.parse(localStorage.getItem(key))||{}}catch{}
let now=0;
const keep=()=>{try{localStorage.setItem(key,JSON.stringify(kept))}catch{}};
function show(to){now=to;const over=to>=papers.length;
papers.forEach((p,i)=>p.hidden=i!==to);end.hidden=!over;bar.hidden=over;
bars.forEach((b,i)=>{const m=kept[papers[i].dataset.code]?.mark;b.dataset.mark=m||"";b.setAttribute("aria-label","Draft "+(i+1)+(m?", marked":", not marked yet"));i===to?b.setAttribute("aria-current","true"):b.removeAttribute("aria-current")});
if(over){const open=papers.filter(p=>!kept[p.dataset.code]?.mark).length;place.textContent="All seen";
left.textContent=open?(open===1?"1 draft has":open+" drafts have")+" no mark yet: the grey ones at the top.":"Every draft has a mark.";
sum.value="Page "+page+"\\n"+papers.flatMap(p=>{const k=kept[p.dataset.code];return k?.mark?[(p.dataset.code+" "+k.mark+" "+(k.word||"")).trim()]:[]}).join("\\n")}
else{const k=kept[papers[to].dataset.code]||{};place.textContent="Draft "+(to+1)+" of "+papers.length;word.value=k.word||"";
document.querySelectorAll(".marks button").forEach(b=>b.setAttribute("aria-pressed",String(Number(b.value)===k.mark)))}
scrollTo(0,0)}
const change=more=>{const code=papers[now].dataset.code;kept[code]={...kept[code],...more};keep()};
word.oninput=()=>change({word:word.value});
document.querySelectorAll(".marks button").forEach(b=>b.onclick=()=>{change({mark:Number(b.value)});show(now+1)});
bars.forEach((b,i)=>b.onclick=()=>show(i));
document.querySelector("#copy").onclick=async e=>{try{await navigator.clipboard.writeText(sum.value);e.target.textContent="Copied"}catch{sum.select();document.execCommand("copy");e.target.textContent="Copied"}};
const first=papers.findIndex(p=>!kept[p.dataset.code]?.mark);show(first<0?papers.length:first);
`;

/** One file that needs nothing else; marks stay in the browser until sent. */
export const ratingPage = ({ page, papers }: Sample) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Mark these drafts</title>
<style>${STYLE}</style>
</head>
<body>
<header>
<h1>Mark these drafts <span id="place"></span></h1>
<p>Would you give this to your learners? Drafts for one lecture follow each other, in mixed order.</p>
<nav aria-label="Drafts">${papers.map(() => '<button type="button"><i></i></button>').join("")}</nav>
</header>
<main data-page="${page}">
${papers
  .map(
    (
      paper,
    ) => `<article data-code="${paper.code}" hidden><h2>${escaped(paper.title)}</h2>
<p class="what">${KIND[paper.kind]}, draft ${paper.code}</p>
${body(paper)}</article>`,
  )
  .join("\n")}
<article id="end" hidden><h2>Send your marks</h2>
<p id="left"></p>
<p>Copy this and paste it in the chat.</p>
<p><textarea id="sum" rows="8" readonly aria-label="Your marks"></textarea></p>
<button type="button" class="next" id="copy">Copy my marks</button></article>
</main>
<div class="bar"><div>
<input id="word" placeholder="What is wrong with it?" aria-label="What is wrong with it? Optional" autocomplete="off">
<div class="marks">${MARKS.map((label, index) => `<button type="button" value="${index + 1}" style="--tone:var(--m${index + 1})">${label}</button>`).join("")}</div>
</div></div>
<script>${SCRIPT}</script>
</body>
</html>
`;
