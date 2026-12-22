import { escapeHtml as esc } from "./panel-chrome.ts";
import { splitPrompt, unanswered, type QuizSession } from "./quiz-model.ts";
import { CSS } from "./strip-html.ts";
import type { QuizResult } from "@veolms/contracts";

type History = { attemptId: string; label: string }[];

export type QuizStripModel =
  | {
      kind: "question";
      session: QuizSession;
      saving: boolean;
      /** The pick on this question is saved (set by the controller; cleared by the next change). */
      saved?: boolean;
      canRun: boolean;
      /** The learner pressed Submit with gaps: ask once more. */
      confirming: boolean;
      history: History;
      /** The last save or submit did not go through; the pick is kept. */
      notice?: string;
    }
  | {
      kind: "result";
      result: QuizResult;
      history: History;
      canRetry: boolean;
    }
  | {
      kind: "message";
      text: string;
      website?: boolean;
      refresh?: boolean;
      /** A quiz already taken, with attempts left: Try again starts the next one. */
      retry?: boolean;
    };

/** `n` is the number on the button and the key (1 to 4), not a list position. */
export type QuizStripMessage =
  | { type: "pick"; n: number }
  | { type: "text"; value: string }
  | {
      type:
        "next" | "back" | "submit" | "run" | "retry" | "website" | "refresh";
    }
  | { type: "view"; attemptId: string }
  /** The page's height in px, so the panel can be grown to fit a question. */
  | { type: "fit"; height: number };

// The quiz page's own look, until it moves to the shared one.
const QUIZ_CSS = `
body{margin:0;padding:16px 18px;display:flex;flex-direction:column;gap:12px;min-height:100vh;box-sizing:border-box;color:var(--vscode-foreground);font:var(--vscode-font-size) var(--vscode-font-family)}
.kind{color:var(--vscode-descriptionForeground);font-size:12px}
.task{color:var(--vscode-descriptionForeground);margin:-6px 0 0;font-size:13px;white-space:pre-line}
.big{height:44px;width:100%;border:1px solid var(--vscode-button-border,var(--vscode-contrastBorder,transparent));border-radius:4px;background:var(--vscode-button-background);color:var(--vscode-button-foreground);font:600 15px var(--vscode-font-family);display:flex;align-items:center;justify-content:center;gap:10px;cursor:pointer}
.big:hover:not(:disabled){background:var(--vscode-button-hoverBackground)}
.big:disabled{opacity:.7;cursor:default}
.ghost{height:30px;width:100%;padding:0 10px;border:1px solid var(--vscode-button-secondaryBackground);background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);border-radius:4px;font:inherit;cursor:pointer}
.score{display:flex;align-items:baseline;gap:8px}
.score b{font-size:22px;font-weight:600}
.score span{color:var(--vscode-descriptionForeground)}
.bar{display:flex;gap:3px;margin-top:-6px}
.seg{flex:1;height:5px;border-radius:2px;background:var(--vscode-editorWidget-border)}
.seg.ok{background:var(--vscode-testing-iconPassed)}
.seg.x{background:var(--vscode-testing-iconFailed)}
.sent{display:flex;align-items:center;gap:8px;color:var(--vscode-descriptionForeground);font-size:12.5px}
select{margin-top:auto;height:30px;width:100%;box-sizing:border-box;background:var(--vscode-dropdown-background);color:var(--vscode-dropdown-foreground);border:1px solid var(--vscode-dropdown-border);border-radius:4px;padding:0 8px;font:inherit}
:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:1px}
.prompt{white-space:pre-wrap;margin:0;font-size:17px;font-weight:600}
.prompt code{font-family:var(--vscode-editor-font-family);background:var(--vscode-textCodeBlock-background);padding:0 4px;border-radius:3px}
.qgrid{display:grid;grid-template-columns:minmax(0,380px) minmax(0,1fr);gap:12px 28px;align-items:start}
.qleft,.qright{display:flex;flex-direction:column;gap:12px;min-width:0}
.opts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;border:0;margin:0;padding:0}
.opt{overflow-wrap:anywhere;min-height:44px;width:100%;box-sizing:border-box;border:1px solid var(--vscode-button-secondaryBackground);border-radius:4px;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);font:inherit;text-align:left;display:flex;align-items:center;gap:10px;padding:6px 10px;cursor:pointer}
.opt:hover{background:var(--vscode-button-secondaryHoverBackground)}
.opt[aria-pressed=true]{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border-color:var(--vscode-focusBorder)}
.ghost kbd,.opt kbd{font:12px var(--vscode-font-family);border:1px solid currentColor;border-radius:3px;padding:0 6px;opacity:.85}
textarea{width:100%;box-sizing:border-box;min-height:90px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,transparent);border-radius:4px;padding:6px;font:inherit}
label{color:var(--vscode-descriptionForeground);font-size:12px}
.nav{display:flex;gap:8px}
.nav .ghost,.nav .big{flex:1}
.nav .sent{flex:none;align-self:center;margin-right:auto}
.ghost{display:flex;justify-content:center;align-items:center;gap:10px}
@media (max-width:560px){.qgrid,.opts{grid-template-columns:minmax(0,1fr)}}
`;

// A written answer goes out when the box loses focus, and only when it changed. Pressing a button also takes the focus,
// and the page redraws when the answer arrives, which would eat the press: so a press holds the answer back and sends it
// when the button is let go (wherever that is) or clicked, just before the button's own message. A key press ends a press
// whose release never reached the page.
const SCRIPT = `const vs=acquireVsCodeApi();let pressing=false,sent;
if(typeof window!=="undefined")vs.postMessage({type:"fit",height:window.innerHeight});
const flush=()=>{const a=document.getElementById("answer");if(a&&a.value!==(sent??a.defaultValue)){sent=a.value;vs.postMessage({type:"text",value:a.value})}};
document.addEventListener("mousedown",e=>{pressing=!!e.target.closest("[data-type]")});
document.addEventListener("mouseup",()=>{if(pressing){pressing=false;flush()}});
document.addEventListener("click",e=>{pressing=false;const b=e.target.closest("[data-type]");if(!b||b.disabled)return;flush();const m={type:b.dataset.type};if(b.dataset.n)m.n=Number(b.dataset.n);vs.postMessage(m)});
document.addEventListener("change",e=>{const t=e.target;if(t.id==="history"&&t.value)vs.postMessage({type:"view",attemptId:t.value});if(t.id==="answer"&&!pressing)flush()});
document.addEventListener("keydown",e=>{pressing=false;if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.stopPropagation();if(/^(TEXTAREA|INPUT)$/.test(e.target.tagName))return;vs.postMessage({type:"run"});return}if(e.ctrlKey||e.metaKey||e.altKey||!/^[1-4]$/.test(e.key))return;const a=document.activeElement;if(a&&/^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName))return;vs.postMessage({type:"pick",n:Number(e.key)})});`;

const plural = (n: number) => `${n} question${n === 1 ? "" : "s"}`;

/** Prompt text is plain; only `code` spans become code. */
const promptHtml = (text: string) =>
  esc(text).replace(/`([^`\n]+)`/g, "<code>$1</code>");

const historySelect = (history: History) =>
  history.length
    ? `<select id="history" aria-label="Your past attempts"><option value="" selected disabled>Past attempts</option>${history
        .map(
          (h) => `<option value="${esc(h.attemptId)}">${esc(h.label)}</option>`,
        )
        .join("")}</select>`
    : "";

function questionBody(m: Extract<QuizStripModel, { kind: "question" }>) {
  const { session } = m;
  const q = session.questions[session.index]!;
  const last = session.index === session.questions.length - 1;
  const answer = session.answers[q.id];
  const gaps = unanswered(session);

  const pickWord =
    q.questionType === "multiple_choice" ? "Pick all that apply" : "Pick one";
  const hint =
    q.questionType === "short_answer"
      ? ""
      : `<p class="task">${pickWord}. Keys 1 to ${q.options.length} also pick.</p>`;
  const answered = !!(
    answer?.selectedOptionIds.length || answer?.textResponse?.trim()
  );
  const saved =
    m.saved && answered && !m.saving && !m.notice
      ? '<span class="sent" role="status">Saved</span>'
      : "";

  const input =
    q.questionType === "short_answer"
      ? `<label for="answer">Your answer</label>
<textarea id="answer">${esc(answer?.textResponse ?? "")}</textarea>`
      : `<fieldset class="opts" aria-label="${pickWord}">${q.options
          .map(
            (o, i) =>
              `<button class="opt" data-type="pick" data-n="${i + 1}" aria-pressed="${answer?.selectedOptionIds.includes(o.id) ?? false}"><kbd>${i + 1}</kbd><span>${esc(o.text)}</span></button>`,
          )
          .join("")}</fieldset>`;

  const submit = !last
    ? ""
    : m.confirming
      ? `<div class="sent wait">Submit with ${gaps} not answered?</div>
<button class="big" data-type="submit">Submit anyway</button>`
      : `${gaps ? `<div class="sent wait">${plural(gaps)} not answered</div>` : ""}
<button class="big" data-type="submit">Submit quiz</button>`;

  return `<div class="qgrid"><div class="qleft"><div class="kind">Quiz · Question ${session.index + 1} of ${session.questions.length}</div>
<p class="prompt">${promptHtml(splitPrompt(q.prompt).text)}</p>
${hint}
${m.canRun ? '<button class="ghost" data-type="run">▶ Run this code <kbd>Ctrl Enter</kbd></button>' : ""}</div>
<div class="qright">
${input}
${m.saving ? '<div class="sent" role="status">Saving…</div>' : ""}
${m.notice ? `<div class="sent wait" role="alert">${esc(m.notice)}</div>` : ""}
<div class="nav">${session.index > 0 ? '<button class="ghost" data-type="back">Back</button>' : ""}${saved}${last ? "" : '<button class="big" data-type="next">Next</button>'}</div>
${submit}
${historySelect(m.history)}</div></div>`;
}

function resultBody(m: Extract<QuizStripModel, { kind: "result" }>) {
  const r = m.result;
  const segs = (r.answers ?? [])
    .map((a) => `<i class="seg ${a.isCorrect ? "ok" : "x"}"></i>`)
    .join("");
  return `<div class="kind">Attempt ${r.attemptNumber}</div>
<div class="score"><b>${r.score} of ${r.maxScore}</b><span>${Math.round(r.percentage)}%</span></div>
${segs ? `<div class="bar" aria-hidden="true">${segs}</div>` : ""}
<div class="sent ${r.passed ? "good" : "wait"}">${r.passed ? "Passed" : "Not passed yet"}</div>
${m.canRetry ? '<button class="big" data-type="retry">Try again</button>' : ""}
${historySelect(m.history)}`;
}

export function quizStripHtml(
  model: QuizStripModel,
  nonce: string,
  cspSource: string,
): string {
  const body =
    model.kind === "question"
      ? questionBody(model)
      : model.kind === "result"
        ? resultBody(model)
        : `<div class="task" role="status">${esc(model.text)}</div>
${model.website ? '<button class="big" data-type="website">Open on the website</button>' : ""}
${model.refresh ? '<button class="big" data-type="refresh">Look again</button>' : ""}
${model.retry ? '<button class="big" data-type="retry">Try again</button>' : ""}`;
  const policy = `default-src 'none'; img-src ${cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${nonce}">${CSS}${QUIZ_CSS}</style></head>
<body>
${body}
<script nonce="${nonce}">${SCRIPT}</script>
</body></html>`;
}

/** A message from the strip, or null when it is not one we sent or makes no sense for what is on screen. */
export function parseQuizStripMessage(
  raw: unknown,
  model: QuizStripModel,
): QuizStripMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { type, n, value, attemptId, height } = raw as Record<string, unknown>;
  if (model.kind === "message") {
    if (type === "website" && model.website) return { type };
    if (type === "refresh" && model.refresh) return { type };
    if (type === "retry" && model.retry) return { type };
    return null;
  }
  const history = model.history;
  if (type === "view")
    return typeof attemptId === "string" &&
      history.some((h) => h.attemptId === attemptId)
      ? { type, attemptId }
      : null;
  if (model.kind === "result")
    return type === "retry" && model.canRetry ? { type } : null;

  const { session } = model;
  const q = session.questions[session.index];
  if (!q) return null;
  const last = session.index === session.questions.length - 1;
  switch (type) {
    case "pick":
      return q.questionType !== "short_answer" &&
        Number.isInteger(n) &&
        (n as number) >= 1 &&
        (n as number) <= q.options.length
        ? { type, n: n as number }
        : null;
    case "text":
      return q.questionType === "short_answer" && typeof value === "string"
        ? { type, value }
        : null;
    case "next":
      return last ? null : { type };
    case "back":
      return session.index > 0 ? { type } : null;
    case "submit":
      return last ? { type } : null;
    case "run":
      return model.canRun ? { type } : null;
    case "fit":
      return typeof height === "number" && height >= 0 && height <= 10000
        ? { type, height }
        : null;
    default:
      return null;
  }
}
