import type { Attempt, AttemptStatus } from "./attempts.ts";
import { verdictLines } from "./checklist.ts";
import type { AnswerState, HintRow } from "./lab-help.ts";
import { escapeHtml as esc } from "./panel-chrome.ts";
import { parseRequestInput, type RequestInput } from "./request-box.ts";
import type { RunState } from "./run-check.ts";

export interface StripModel {
  /** What kind of lab, for the learner: "Node.js". */
  kind: string;
  /** "Lab 3 of 5", when the course outline is known. */
  position?: string;
  title: string;
  /** Already plain text (see plainTask). */
  task: string;
  state: RunState;
  /** Newest first. */
  attempts: Pick<
    Attempt,
    "n" | "at" | "passed" | "total" | "status" | "server"
  >[];
  /** The attempt shown beside the code, if any. */
  viewing?: number;
  /** For "4 min ago"; defaults to now. */
  now?: number;
  /** What the server's verdict is called: the flavour's display name. */
  displayName?: string;
  /** Every check passed and the server has not said otherwise (see winModel). */
  win?: boolean;
  /** The next unfinished lab, only with a win. */
  next?: { title: string };
  /** The help column: hints, and the answer button. Left out, the column is not drawn. */
  help?: {
    hints: HintRow[];
    answer?: AnswerState;
    /** Why a click did nothing, e.g. "The answer opens when you pass." */
    note?: string;
  };
  /** "Ask about this check": the folded row, and the post the learner edits once opened. */
  ask?: {
    canAsk: boolean;
    open: boolean;
    text: string;
    busy?: boolean;
    error?: string;
    posted?: { threadId: string };
  };
  /** "Send a request", only for a Node lab: the learner's own server and what they typed. */
  request?: {
    running: boolean;
    listening?: boolean;
    port?: number;
    note?: string;
    method: "GET" | "POST";
    path: string;
    body: string;
    /** Set once the learner opened or folded the box; else it opens with the server. */
    open?: boolean;
    /** Plain lines of the server's reply: shown escaped and cut. */
    reply?: string[];
    busy?: boolean;
  };
}

/** The task's first two lines as plain text: markdown symbols removed. */
export function plainTask(statement: string, lines = 2): string {
  return statement
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|`|\*|_)/g, "")
        .trim(),
    )
    .filter(Boolean)
    .slice(0, lines)
    .join("\n");
}

/** The attempts list says how far the server's check got; a restored copy says nothing. */
const SUFFIX: Record<AttemptStatus, string> = {
  waiting: "waiting",
  checking: "checking",
  confirmed: "confirmed",
  different: "different",
  "not-checked": "not checked",
  local: "",
};

// A pass the server only took on trust is "saved", as on the attempt page.
function suffix(a: Pick<Attempt, "status" | "server">): string {
  const word =
    a.status === "confirmed" && !a.server?.rerun ? "saved" : SUFFIX[a.status];
  return word && ` · ${word}`;
}

function ago(iso: string, now: number): string {
  const min = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!(min >= 1)) return "just now";
  if (min < 60) return `${min} min ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

const icon = (d: string) =>
  `<svg class="ic" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`;
// Shapes of the codicons play, check and warning.
const PLAY = icon("M4 2.5v11l9-5.5z");
const CHECK = icon("M6.5 11.5 3 8l1-1 2.5 2.5L12 4l1 1z");
const WARN = icon("M8 1.5 15 14H1zM7.4 6v4h1.2V6zm0 5v1.2h1.2V11z");

export const CSS = `
body{margin:0;padding:16px 18px;display:flex;flex-direction:column;gap:12px;min-height:100vh;box-sizing:border-box;color:var(--vscode-foreground);font:var(--vscode-font-size) var(--vscode-font-family)}
.kind{color:var(--vscode-descriptionForeground);font-size:12px}
.title{font-size:17px;font-weight:600;margin:-8px 0 0;color:var(--vscode-foreground)}
.task{color:var(--vscode-descriptionForeground);margin:-6px 0 0;font-size:13px;white-space:pre-line}
.link{background:none;border:0;padding:0;color:var(--vscode-textLink-foreground);cursor:pointer;font:inherit;text-align:left;width:fit-content}
.link:hover{color:var(--vscode-textLink-activeForeground);text-decoration:underline}
.big{height:44px;width:100%;border:1px solid var(--vscode-button-border,var(--vscode-contrastBorder,transparent));border-radius:4px;background:var(--vscode-button-background);color:var(--vscode-button-foreground);font:600 15px var(--vscode-font-family);display:flex;align-items:center;justify-content:center;gap:10px;cursor:pointer}
.big:hover:not(:disabled){background:var(--vscode-button-hoverBackground)}
.big.green{background:var(--vscode-testing-iconPassed);color:var(--vscode-editor-background)}
.big:disabled{opacity:.7;cursor:default}
.big kbd{font:12px var(--vscode-font-family);opacity:.8;border:1px solid var(--vscode-button-foreground);border-radius:3px;padding:0 5px}
.ghost{height:30px;width:100%;border:1px solid var(--vscode-button-secondaryBackground);background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);border-radius:4px;font:inherit;cursor:pointer}
.score{display:flex;align-items:baseline;gap:8px}
.score b{font-size:22px;font-weight:600}
.score span{color:var(--vscode-descriptionForeground)}
.bar{display:flex;gap:3px;margin-top:-6px}
.bar.win .seg{height:6px}
.seg{flex:1;height:5px;border-radius:2px;background:var(--vscode-editorWidget-border)}
.seg.ok{background:var(--vscode-testing-iconPassed)}
.seg.x{background:var(--vscode-testing-iconFailed)}
.seg.d{background:var(--vscode-progressBar-background)}
.seg.o{background:var(--vscode-editorWidget-border)}
.sent{display:flex;align-items:center;gap:8px;color:var(--vscode-descriptionForeground);font-size:12.5px}
.sent.good .ic{color:var(--vscode-testing-iconPassed)}
.sent.wait .ic{color:var(--vscode-editorWarning-foreground)}
.strip{display:grid;gap:12px 28px;flex:1}
.strip.two{grid-template-columns:minmax(0,1fr) minmax(0,380px)}
.main{display:flex;flex-direction:column;gap:12px;min-width:0}
.side{display:flex;flex-direction:column;gap:10px;min-width:0;border-left:1px solid var(--vscode-editorWidget-border);padding-left:22px}
.side h4{margin:0;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--vscode-descriptionForeground)}
.hint{border-left:3px solid var(--vscode-textLink-foreground);background:var(--vscode-textBlockQuote-background);padding:6px 10px}
.hint{white-space:pre-line}
.hint small{display:block;margin-bottom:2px;color:var(--vscode-descriptionForeground)}
.ghost{display:flex;justify-content:space-between;align-items:center;padding:0 10px}
.arrow{color:var(--vscode-descriptionForeground)}
.post{width:100%;height:150px;box-sizing:border-box;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-editorWidget-border));border-radius:2px;padding:6px 8px;font:12px/1.5 var(--vscode-editor-font-family);resize:vertical}
.row{display:flex;gap:14px;align-items:center}
.small{height:26px;padding:0 12px;border:0;border-radius:2px;background:var(--vscode-button-background);color:var(--vscode-button-foreground);font:inherit;cursor:pointer}
.small:disabled{opacity:.6;cursor:default}
.err{color:var(--vscode-errorForeground)}
.dim{color:var(--vscode-descriptionForeground)}
.req{border-top:1px solid var(--vscode-editorWidget-border);padding-top:8px}
.req summary{cursor:pointer;font-size:11px;font-weight:600;letter-spacing:.02em;text-transform:uppercase;color:var(--vscode-descriptionForeground)}
.req .row{display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap}
.req .ok{color:var(--vscode-testing-iconPassed)}
.req select{margin:0;width:auto;height:26px}
.req input,.req textarea{box-sizing:border-box;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-editorWidget-border));border-radius:2px;padding:3px 8px;font:12px var(--vscode-editor-font-family)}
.req input{flex:1;min-width:80px}
.req textarea{width:100%;height:56px;margin-top:8px;resize:vertical}
.reply{margin:8px 0 0;padding:6px 8px;max-height:140px;overflow:auto;white-space:pre-wrap;word-break:break-all;font:12px/1.5 var(--vscode-editor-font-family);background:var(--vscode-editor-background);border:1px solid var(--vscode-editorWidget-border)}
@media(max-width:560px){.strip.two{grid-template-columns:minmax(0,1fr)}.side{border-left:0;padding-left:0}}
select{margin-top:auto;height:30px;width:100%;box-sizing:border-box;background:var(--vscode-dropdown-background);color:var(--vscode-dropdown-foreground);border:1px solid var(--vscode-dropdown-border);border-radius:4px;padding:0 8px;font:inherit}
:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:1px}
`;

const SCRIPT = `const vs=acquireVsCodeApi();
document.addEventListener("click",e=>{const b=e.target.closest("[data-type]");if(!b||b.disabled)return;const m={type:b.dataset.type};if(b.dataset.n)m.n=Number(b.dataset.n);vs.postMessage(m)});
document.addEventListener("change",e=>{if(e.target.id==="attempts")vs.postMessage({type:"view",n:Number(e.target.value)})});
const q=i=>document.getElementById(i);
// The page's own memory across a redraw: where the caret was, and whether the post box was already opened.
const set=o=>vs.setState(Object.assign({},vs.getState(),o));
const input=()=>({method:q("method").value,path:q("path").value,body:q("body").value});
const draft=()=>vs.postMessage({type:"draft",input:input(),open:q("req").open});
const send=()=>{if(!q("send").disabled)vs.postMessage({type:"send",input:input()})};
const req=q("req");
if(req){
q("send").addEventListener("click",send);
req.addEventListener("change",()=>{q("body").hidden=q("method").value!=="POST";draft()});
req.addEventListener("toggle",draft);
let t;
req.addEventListener("input",()=>{clearTimeout(t);t=setTimeout(draft,150)});
// A redraw (the server came up) must not take the caret away from what is being typed, and a field left must not get it back.
req.addEventListener("focusin",e=>{const f=e.target.id;set(f==="path"||f==="body"?{f,s:e.target.selectionStart,e:e.target.selectionEnd}:{f:null})});
req.addEventListener("focusout",()=>set({f:null}));
req.addEventListener("keyup",e=>{const f=e.target.id;if(f==="path"||f==="body")set({f,s:e.target.selectionStart,e:e.target.selectionEnd})});
const was=vs.getState();
if(was&&was.f&&q(was.f)&&!q(was.f).hidden){q(was.f).focus();q(was.f).setSelectionRange(was.s,was.e)}
req.addEventListener("keydown",e=>{if(e.key!=="Enter"||e.target.id==="method")return;if(e.target.id==="body"&&!(e.ctrlKey||e.metaKey))return;e.preventDefault();e.stopPropagation();send()});
}
// A redraw starts at the top: bring a reply that just arrived into view, once.
const rp=q("reply");
if(rp&&(vs.getState()||{}).r!==rp.textContent){set({r:rp.textContent});rp.scrollIntoView({block:"nearest"})}
const a=q("askText");
const w=vs.getState()||{};
if(a){
const keep=()=>set({f:"askText",s:a.selectionStart,e:a.selectionEnd});
let at;
const flush=()=>{clearTimeout(at);vs.postMessage({type:"askText",text:a.value})};
a.addEventListener("input",()=>{keep();clearTimeout(at);at=setTimeout(flush,150)});
a.addEventListener("blur",()=>{flush();set({f:null})});
a.addEventListener("keyup",keep);
// Ctrl+Enter posts (it must not reach VS Code, where it would run the check); a post in progress is left alone.
a.addEventListener("keydown",e=>{if(e.key!=="Enter"||!(e.ctrlKey||e.metaKey))return;e.preventDefault();e.stopPropagation();if(!a.readOnly){flush();vs.postMessage({type:"askSend"})}});
if(w.f==="askText"){a.focus();a.setSelectionRange(w.s,w.e)}else if(!w.asked){a.focus();keep()}
set({asked:true});
}else if(w.asked)set({asked:false});`;

/** The most the post box takes: a little over what a question can hold. */
export const ASK_LIMIT = 30_000;

/** The reply box shows at most this many characters of what the learner's server said. */
const REPLY_SHOWN = 2000;

function requestBox(r: NonNullable<StripModel["request"]>): string {
  const status = !r.running
    ? `<span class="dim">not running</span> <button class="link" data-type="serverStart">Start my server</button>`
    : r.listening
      ? `<span class="ok">running on port ${Number(r.port)}</span> <button class="link" data-type="serverStop">Stop</button>`
      : `<span class="dim">starting on port ${Number(r.port)}…</span> <button class="link" data-type="serverStop">Stop</button>`;
  const text = (r.reply ?? []).join("\n");
  const shown =
    text.length > REPLY_SHOWN
      ? `${text.slice(0, REPLY_SHOWN)}\n(Showing the first ${REPLY_SHOWN} characters.)`
      : text;
  const opt = (m: string) =>
    `<option value="${m}"${r.method === m ? " selected" : ""}>${m}</option>`;
  return `<details class="req" id="req"${(r.open ?? (r.running || r.reply?.length || r.note)) ? " open" : ""}>
<summary>Send a request</summary>
<div class="row"><span class="dim">Your server:</span> ${status}</div>
${r.note ? `<div class="dim">${esc(r.note)}</div>` : ""}
<div class="row"><select id="method" aria-label="Method">${opt("GET")}${opt("POST")}</select><input id="path" aria-label="Path" value="${esc(r.path)}"><button class="small" id="send"${r.running && !r.busy ? "" : " disabled"}>${r.busy ? "Sending…" : "Send"}</button></div>
<textarea id="body" aria-label="Body"${r.method === "POST" ? "" : " hidden"}>${esc(r.body)}</textarea>
${shown ? `<pre class="reply" id="reply">${esc(shown)}</pre>` : ""}
</details>`;
}

function helpSide(
  help: StripModel["help"],
  win?: boolean,
  request?: StripModel["request"],
  ask?: StripModel["ask"],
): string {
  if (!help && !win && !request && !ask?.canAsk) return "";
  // A win shows only the good news: hints and the answer are for a lab that is still failing.
  const rows: string[] = win
    ? [
        `<div class="dim">Nice work. Run &amp; check again any time with Ctrl Enter.</div>`,
      ]
    : (help?.hints ?? []).map((h) =>
        h.body !== undefined
          ? `<div class="hint"><small>Hint ${h.n} of ${help?.hints.length}</small>${esc(plainTask(h.body, Infinity))}</div>`
          : `<div class="dim">Hint ${h.n} opens after ${h.left} more ${h.left === 1 ? "try" : "tries"}.</div>`,
      );
  if (!win) {
    const a = help?.answer;
    if (a?.state === "ready")
      rows.push(
        `<button class="ghost" data-type="answer">See the answer beside your code<span class="arrow">›</span></button>`,
      );
    else if (a?.state === "offline")
      rows.push(
        `<button class="ghost" disabled>See the answer (needs the internet)</button>`,
      );
    else if (a?.state === "locked")
      rows.push(`<div class="dim">${esc(a.reason)}</div>`);
    if (help?.note) rows.push(`<div class="dim">${esc(help.note)}</div>`);
  }
  // The request box sits above "Ask about this check", as in the approved picture.
  const box = request ? requestBox(request) : "";
  const askRow = ask?.canAsk
    ? `<button class="ghost" data-type="ask">Ask about this check<span class="arrow">›</span></button>`
    : "";
  return rows.length || box || askRow
    ? `<div class="side">\n${rows.length || askRow ? `<h4>HELP</h4>\n` : ""}${rows.length ? `${rows.join("\n")}\n` : ""}${box}${box ? "\n" : ""}${askRow}${askRow ? "\n" : ""}</div>`
    : "";
}

/** The open "Ask about this check": the post to edit on the left, who sees it on the right. */
function askBody(a: NonNullable<StripModel["ask"]>): string {
  const left = a.posted
    ? `<div class="kind">Ask the lesson discussion</div>
<div class="task">Posted on the lesson's discussion.</div>
<div class="row"><button class="small" data-type="askOpen">Open it</button><button class="link" data-type="askDiscard">Done</button></div>`
    : `<div class="kind">Ask the lesson discussion</div>
<label class="dim" for="askText">Your post (you can edit it)</label>
<textarea class="post" id="askText" maxlength="${ASK_LIMIT}"${a.busy ? " readonly" : ""}>${esc(a.text)}</textarea>
${a.error ? `<div class="err" role="alert">${esc(a.error)}</div>` : ""}
<div class="row"><button class="small" data-type="askSend"${a.busy ? " disabled" : ""}>${a.busy ? "Posting…" : "Post to the discussion"}</button><button class="link" data-type="askDiscard">Cancel</button></div>`;
  return `<div class="strip two">
<div class="main">
${left}
</div>
<div class="side">
<h4>WHO SEES IT</h4>
<div class="dim">Everyone in this course who opens the lesson's discussion.</div>
</div>
</div>`;
}

export function stripHtml(
  model: StripModel,
  nonce: string,
  cspSource: string,
): string {
  const now = model.now ?? Date.now();
  const name = model.displayName ?? "ProCodrr";
  const { state, viewing } = model;
  const newest = model.attempts[0];

  const kind =
    viewing !== undefined
      ? `Looking at attempt ${viewing}`
      : [model.position, model.kind].filter(Boolean).join(" · ");
  // While the server confirms a win, the task slot says so (as the approved picture).
  const confirming =
    model.win && state.phase === "finished" && state.status === "checking";
  const task =
    viewing !== undefined
      ? "Left: attempt " + viewing + ". Right: your code now."
      : confirming
        ? `Passed on your computer. ${name} is confirming…`
        : model.task;

  let action: string;
  if (viewing !== undefined)
    action = `<button class="big" data-type="restore" data-n="${Number(viewing)}">Restore attempt ${viewing}</button>
<button class="ghost" data-type="back">Back to my code</button>`;
  else if (state.phase === "running")
    action = `<button class="big" id="run" disabled>Checking… ${state.done} of ${state.total}</button>`;
  else if (model.win && model.next)
    action = `<button class="big green" data-type="next">Next lab: ${esc(model.next.title)} →</button>`;
  else
    action = `<button class="big" id="run" data-type="run">${PLAY}Run &amp; check <kbd>Ctrl Enter</kbd></button>`;

  let score = "";
  if (viewing === undefined) {
    if (state.phase === "running") {
      const segs = Array.from(
        { length: state.total },
        (_, i) => `<i class="seg ${i < state.done ? "d" : "o"}"></i>`,
      ).join("");
      score = `<div class="bar" aria-hidden="true">${segs}</div>`;
    } else if (state.phase === "finished") {
      // Whenever the server has a result, the bar shows its checks, not the learner's:
      // "agreed" compares pass or fail only, so the counts can still differ.
      const results = state.server
        ? state.server.results
        : state.report.results;
      // The score is the server's own count: its check details can be pruned and leave no results.
      const { passed, total } = state.server ?? {
        passed: results.filter((r) => r.passed).length,
        total: results.length,
      };
      const segs = results
        .map((r) => `<i class="seg ${r.passed ? "ok" : "x"}"></i>`)
        .join("");
      const [text] = verdictLines({
        status: state.status,
        name,
        localPassed:
          state.report.results.length > 0 &&
          state.report.results.every((r) => r.passed),
        attempt: state.attempt.n,
        files: [],
        showHiddenInputs: false,
        server: state.server,
      });
      const line =
        !text || confirming
          ? ""
          : state.status === "confirmed" &&
              state.server &&
              state.server.total > 0 &&
              state.server.passed === state.server.total
            ? `<div class="sent good">${CHECK}${esc(text)}</div>`
            : state.status === "checking" || state.status === "confirmed"
              ? `<div class="sent">${esc(text)}</div>`
              : `<div class="sent wait">${WARN}${esc(text)}</div>`;
      score = `<div class="score"><b>${passed} of ${total}</b><span>checks passed</span></div>
<div class="bar${model.win ? " win" : ""}" aria-label="${passed} of ${total} checks passed">${segs}</div>
${line}`;
    } else if (state.phase === "stopped") {
      score = `<div class="sent wait">${WARN}${esc(state.message)}</div>`;
      if (state.link)
        score += `\n<div class="dim">${esc(`${state.link.label}: ${state.link.url}`)}</div>`;
    } else if (newest) {
      // The server's count once it has answered: after a reload it still says what ProCodrr found.
      const { passed, total } = newest.server ?? newest;
      score = `<div class="score"><b>${passed} of ${total}</b><span>checks passed</span></div>`;
    }
  }

  const picked = viewing ?? newest?.n;
  const options = model.attempts
    .map(
      (a) =>
        `<option value="${a.n}"${a.n === picked ? " selected" : ""}>${esc(
          `Attempt ${a.n} · ${(a.server ?? a).passed}/${(a.server ?? a).total} · ${ago(a.at, now)}${suffix(a)}`,
        )}</option>`,
    )
    .join("");
  const select = model.attempts.length
    ? `<select id="attempts" aria-label="Attempts on this lab">${options}</select>`
    : "";

  const side = helpSide(model.help, model.win, model.request, model.ask);
  const policy = `default-src 'none'; img-src ${cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
  const body = model.ask?.open
    ? askBody(model.ask)
    : `<div class="strip${side ? " two" : ""}">
<div class="main">
<div class="kind">${esc(kind)}</div>
<div class="title">${esc(model.title)}</div>
<div class="task">${esc(task)}</div>
${viewing === undefined ? '<button class="link" data-type="task">Read the whole task</button>' : ""}
${action}
${score}
${select}
</div>
${side}
</div>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${nonce}">${CSS}</style></head>
<body>
${body}
<script nonce="${nonce}">${SCRIPT}</script>
</body></html>`;
}

export type StripMessage =
  | {
      type:
        | "run"
        | "task"
        | "back"
        | "answer"
        | "next"
        | "serverStart"
        | "serverStop"
        | "ask"
        | "askSend"
        | "askDiscard"
        | "askOpen";
    }
  /** The post as typed, kept so a redraw does not lose it. */
  | { type: "askText"; text: string }
  | { type: "view" | "restore"; n: number }
  /** "draft" is what is typed in the request box, kept so a redraw does not lose it. */
  | { type: "send"; input: RequestInput }
  | { type: "draft"; input: RequestInput; open?: boolean }
  /** A send the box cannot make (bad path, too much text): the strip says why. */
  | { type: "refused" };

/** A message from the strip, or undefined when it is not one we sent (or names an attempt that does not exist). */
export function parseStripMessage(
  m: unknown,
  knownAttempts: number[],
): StripMessage | undefined {
  if (typeof m !== "object" || m === null) return undefined;
  const { type, n, input, open, text } = m as {
    type?: unknown;
    text?: unknown;
    n?: unknown;
    input?: unknown;
    open?: unknown;
  };
  if (type === "send" || type === "draft") {
    const parsed = parseRequestInput(input);
    if (type === "send")
      return parsed ? { type, input: parsed } : { type: "refused" };
    return (
      parsed && {
        type,
        input: parsed,
        ...(typeof open === "boolean" ? { open } : {}),
      }
    );
  }
  if (
    type === "serverStart" ||
    type === "serverStop" ||
    type === "run" ||
    type === "task" ||
    type === "back" ||
    type === "answer" ||
    type === "next" ||
    type === "ask" ||
    type === "askSend" ||
    type === "askDiscard" ||
    type === "askOpen"
  )
    return { type };
  if (type === "askText")
    return typeof text === "string" && text.length <= ASK_LIMIT
      ? { type, text }
      : undefined;
  if (
    (type === "view" || type === "restore") &&
    Number.isInteger(n) &&
    knownAttempts.includes(n as number)
  )
    return { type, n: n as number };
  return undefined;
}
