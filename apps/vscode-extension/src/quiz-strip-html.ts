import { escapeHtml as esc } from "./panel-chrome.ts";
import { splitPrompt, unanswered, type QuizSession } from "./quiz-model.ts";
import {
  button,
  CSS,
  FAILED,
  icon,
  KEEP_FOCUS,
  list,
  note,
  PASSED,
  PLAY,
  row,
  tipBox,
  whoLine,
} from "./strip-html.ts";
import type { QuizResult } from "@veolms/contracts";

type History = { attemptId: string; label: string }[];

/** What every page of the panel is drawn with. */
type Frame = {
  title: string;
  /** Says Cmd instead of Ctrl. */
  mac: boolean;
  /** The logo, inline (see logoSvg). */
  logo: string;
};

export type QuizStripModel = Frame &
  (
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
        /** At most one tip, above the question. */
        tip?: { id: string; text: string };
      }
    | {
        kind: "result";
        result: QuizResult;
        history: History;
        canRetry: boolean;
        /** The next lab to do, once the outline is read. */
        next?: { title: string };
      }
    | {
        kind: "message";
        text: string;
        website?: boolean;
        refresh?: boolean;
        /** A quiz already taken, with attempts left: Try again starts the next one. */
        retry?: boolean;
      }
  );

/** `n` is the number on the button and the key (1 to 4), not a list position. */
export type QuizStripMessage =
  | { type: "pick"; n: number; key?: true }
  | { type: "text"; value: string }
  | {
      type:
        | "next"
        | "back"
        | "submit"
        | "run"
        | "retry"
        | "website"
        | "refresh"
        | "lessons"
        | "nextLab"
        | "tipClose";
    }
  | { type: "view"; attemptId: string }
  /** The panel's height and the height the content takes, in px, so the panel can be grown to fit a question. */
  | { type: "fit"; height: number; need: number };

// A written answer goes out when the box loses focus, and only when it changed. Pressing a button also takes the focus,
// and the page redraws when the answer arrives, which would eat the press: so a press holds the answer back and sends it
// when the button is let go (wherever that is) or clicked, just before the button's own message. A key press ends a press
// whose release never reached the page.
// The arrow keys only move between the radio options: every pick is saved, so moving must not pick.
const SCRIPT = `const vs=acquireVsCodeApi();let pressing=false,sent;
${KEEP_FOCUS}
// Again on a resize: a panel that is only just opening measures as nothing.
if(typeof window!=="undefined")(window.onresize=()=>vs.postMessage({type:"fit",height:window.innerHeight,need:document.querySelector(".nat").scrollHeight}))();
const draft=(vs.getState()||{}).d,box=draft&&document.getElementById("answer");
// Typed since the last send: a redraw (an earlier save that ended) must not take it, or the caret.
if(box&&draft.q===box.dataset.q)if(draft.v===box.value)set({d:null});else{box.value=draft.v;box.focus({preventScroll:true});box.setSelectionRange(draft.s,draft.e)}
document.addEventListener("input",e=>{const t=e.target;if(t.id==="answer")set({d:{q:t.dataset.q,v:t.value,s:t.selectionStart,e:t.selectionEnd}})});
const flush=()=>{const a=document.getElementById("answer");if(a&&a.value!==(sent??a.defaultValue)){sent=a.value;vs.postMessage({type:"text",value:a.value})}};
// A restored text fires no change event, so leaving the box sends it too.
document.addEventListener("focusout",e=>{if(e.target?.id==="answer"&&!pressing)flush()});
document.addEventListener("mousedown",e=>{pressing=!!e.target.closest("[data-type]")});
document.addEventListener("mouseup",()=>{if(pressing){pressing=false;flush()}});
document.addEventListener("click",e=>{pressing=false;const b=e.target.closest("[data-type]");if(!b||b.disabled)return;flush();const m={type:b.dataset.type};if(b.dataset.n)m.n=Number(b.dataset.n);vs.postMessage(m)});
document.addEventListener("change",e=>{const t=e.target;if(t.id==="history"&&t.value)vs.postMessage({type:"view",attemptId:t.value});if(t.id==="answer"&&!pressing)flush()});
document.addEventListener("keydown",e=>{pressing=false;if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();e.stopPropagation();if(/^(TEXTAREA|INPUT)$/.test(e.target.tagName))return;vs.postMessage({type:"run"});return}if(e.ctrlKey||e.metaKey||e.altKey)return;if(/^Arrow/.test(e.key)){const b=e.target.closest("[role=radio]");if(!b)return;e.preventDefault();const all=[...document.querySelectorAll("[role=radio]")];all[(all.indexOf(b)+(/Down|Right/.test(e.key)?1:all.length-1))%all.length].focus();return}if(!/^[1-4]$/.test(e.key))return;const a=document.activeElement;if(a&&/^(TEXTAREA|INPUT|SELECT)$/.test(a.tagName))return;vs.postMessage({type:"pick",n:Number(e.key),key:true})});`;

// VS Code's radio marks, and its checkbox: the codicons circle-outline, circle-filled, chrome-maximize and check.
const OFF =
  "M12 8Q12 9.07 11.47 10Q10.93 10.93 10 11.47Q9.07 12 8 12Q6.93 12 6 11.47Q5.07 10.93 4.53 10Q4 9.07 4 8Q4 6.93 4.53 6Q5.07 5.07 6 4.53Q6.93 4 8 4Q9.07 4 10 4.53Q10.93 5.07 11.47 6Q12 6.93 12 8ZM8 10.61Q9.07 10.61 9.84 9.84Q10.61 9.07 10.61 8Q10.61 6.93 9.84 6.16Q9.07 5.39 8 5.39Q6.93 5.39 6.16 6.16Q5.39 6.93 5.39 8Q5.39 9.07 6.16 9.84Q6.93 10.61 8 10.61Z";
const ON =
  "M10.03 4.53Q10.45 4.8 10.83 5.17Q11.2 5.55 11.47 5.97Q11.73 6.4 11.87 6.93Q12 7.47 12 8Q12 8.53 11.87 9.07Q11.73 9.6 11.47 10.03Q11.2 10.45 10.83 10.83Q10.45 11.2 10.03 11.47Q9.6 11.73 9.07 11.87Q8.53 12 8 12Q7.47 12 6.93 11.87Q6.4 11.73 5.97 11.47Q5.55 11.2 5.17 10.83Q4.8 10.45 4.53 10.03Q4.27 9.6 4.13 9.07Q4 8.53 4 8Q4 7.47 4.13 6.93Q4.27 6.4 4.53 5.97Q4.8 5.55 5.17 5.17Q5.55 4.8 5.97 4.53Q6.4 4.27 6.93 4.13Q7.47 4 8 4Q8.53 4 9.07 4.13Q9.6 4.27 10.03 4.53Z";
const BOX =
  "M11.52 1.97Q12.53 2.03 13.25 2.75Q13.97 3.47 13.97 4.48L14.03 11.52Q14.03 12.53 13.28 13.28Q12.53 14.03 11.52 13.97H4.48Q3.47 13.97 2.75 13.25Q2.03 12.53 2.03 11.52V4.48Q2.03 3.47 2.75 2.75Q3.47 2.03 4.48 2.03ZM2.99 11.52Q2.99 12.11 3.44 12.56Q3.89 13.01 4.48 13.01H11.52Q12.11 13.01 12.56 12.56Q13.01 12.11 13.01 11.52V4.48Q13.01 3.89 12.56 3.44Q12.11 2.99 11.52 2.99H4.48Q3.89 2.99 3.44 3.44Q2.99 3.89 2.99 4.48Z";
const CHECKED =
  "M11.52 1.97Q12.53 2.03 13.25 2.75Q13.97 3.47 13.97 4.48L14.03 11.52Q14.03 12.53 13.28 13.28Q12.53 14.03 11.52 13.97H4.48Q3.47 13.97 2.75 13.25Q2.03 12.53 2.03 11.52V4.48Q2.03 3.47 2.75 2.75Q3.47 2.03 4.48 2.03ZM2.99 11.52Q2.99 12.11 3.44 12.56Q3.89 13.01 4.48 13.01H11.52Q12.11 13.01 12.56 12.56Q13.01 12.11 13.01 11.52V4.48Q13.01 3.89 12.56 3.44Q12.11 2.99 11.52 2.99H4.48Q3.89 2.99 3.44 3.44Q2.99 3.89 2.99 4.48ZM11.81 5.5 6.72 10.3Q6.63 10.4 6.49 10.4Q6.37 10.4 6.27 10.3L4.19 8.22Q4.09 8.13 4.09 8Q4.09 7.87 4.19 7.79Q4.29 7.71 4.4 7.71Q4.51 7.71 4.61 7.78L6.49 9.7L11.39 5.09Q11.49 4.99 11.62 4.99Q11.74 4.99 11.82 5.09Q11.91 5.19 11.91 5.31Q11.91 5.44 11.81 5.5Z";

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

const ALL_LESSONS = button('data-type="lessons"', "All lessons");

function questionBody(m: Extract<QuizStripModel, { kind: "question" }>) {
  const { session } = m;
  const q = session.questions[session.index]!;
  const last = session.index === session.questions.length - 1;
  const answer = session.answers[q.id];
  const gaps = unanswered(session);
  const written = q.questionType === "short_answer";
  const many = q.questionType === "multiple_choice";

  const hint = written
    ? ""
    : `<p class="dim">${many ? "Pick all that apply" : "Pick one"}.</p>`;
  const input = written
    ? `<label class="dim" for="answer">Your answer</label>
<textarea class="post answer" id="answer" data-q="${esc(`${session.attemptId} ${q.id}`)}">${esc(answer?.textResponse ?? "")}</textarea>`
    : `<div class="opts" role="${many ? "group" : "radiogroup"}" aria-label="Answers">${q.options
        .map((o, i) => {
          const on = answer?.selectedOptionIds.includes(o.id) ?? false;
          const mark = many ? (on ? CHECKED : BOX) : on ? ON : OFF;
          return `<button class="opt" role="${many ? "checkbox" : "radio"}" aria-checked="${on}" data-type="pick" data-n="${i + 1}">${icon(mark, on ? "" : "quiet")}<span class="grow">${esc(o.text)}</span><span class="key">${i + 1}</span></button>`;
        })
        .join("")}</div>`;

  const left = !last
    ? ""
    : m.confirming
      ? note(`Submit with ${gaps} not answered?`)
      : gaps
        ? `<p class="dim">${plural(gaps)} not answered</p>`
        : "";
  const answered = !!(
    answer?.selectedOptionIds.length || answer?.textResponse?.trim()
  );
  const status = m.saving
    ? "Saving…"
    : m.saved && answered && !m.notice
      ? "Saved"
      : "";
  const key = m.mac ? "Cmd" : "Ctrl";
  const actions = [
    session.index > 0 ? button('data-type="back"', "Back") : "",
    last
      ? button(
          'data-type="submit"',
          m.confirming ? "Submit anyway" : "Submit quiz",
          false,
        )
      : button('data-type="next"', "Next", false),
    m.canRun
      ? button(
          'data-type="run"',
          `${icon(PLAY)}Run this code <kbd>${key}+Enter</kbd>`,
        )
      : "",
    ALL_LESSONS,
    status ? `<span class="dim" role="status">${status}</span>` : "",
  ];

  return `${whoLine(m.logo, m.title, `Question ${session.index + 1} of ${session.questions.length}`)}
${tipBox(m.tip)}
<div class="cols one"><div class="col">
<p class="ask">${promptHtml(splitPrompt(q.prompt).text)}</p>
${hint}
${input}
${left}
<div class="btns">${actions.join("")}</div>
${m.notice ? note(m.notice, true, "alert") : ""}
${historySelect(m.history)}
</div></div>`;
}

function resultBody(m: Extract<QuizStripModel, { kind: "result" }>) {
  const r = m.result;
  const answers = r.answers ?? [];
  // Right answers are counted, never `score`: those are points.
  const got = answers.length
    ? `${answers.filter((a) => a.isCorrect).length} of ${answers.length} right`
    : `${r.score} of ${r.maxScore} points`;
  const rows = answers.map((a, i) =>
    row(
      a.isCorrect ? icon(PASSED, "pass") : icon(FAILED, "fail"),
      `${promptHtml(splitPrompt(a.prompt).text || `Question ${i + 1}`)}<small class="plain">${a.isCorrect ? "Right" : "Not right yet"}</small>`,
    ),
  );
  // After a failed try with tries left, trying again is the way on.
  const again = !r.passed && m.canRetry;
  const retry = m.canRetry
    ? button('data-type="retry"', "Try again", !again)
    : "";
  const next = m.next
    ? button('data-type="nextLab"', `Next: ${esc(m.next.title)}`, again)
    : "";
  const actions = [...(again ? [retry, next] : [next, retry]), ALL_LESSONS];
  return `${whoLine(m.logo, m.title, `Attempt ${r.attemptNumber}`)}
<div class="cols${rows.length ? "" : " one"}"><div class="col">
<p role="status"><b>${r.passed ? "Passed" : "Not passed yet"}, ${got}.</b></p>
<div class="btns">${actions.join("")}</div>
${historySelect(m.history)}
</div>
${rows.length ? `<div class="col side"><h2>Your answers</h2>${list(rows)}</div>` : ""}
</div>`;
}

function messageBody(m: Extract<QuizStripModel, { kind: "message" }>) {
  const actions = [
    m.website
      ? button('data-type="website"', "Open on the website", false)
      : "",
    m.refresh ? button('data-type="refresh"', "Look again", false) : "",
    m.retry ? button('data-type="retry"', "Try again", false) : "",
    ALL_LESSONS,
  ];
  return `${whoLine(m.logo, m.title)}
<div class="cols one"><div class="col">
<p class="dim" role="status">${esc(m.text)}</p>
<div class="btns">${actions.join("")}</div>
</div></div>`;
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
        : messageBody(model);
  const policy = `default-src 'none'; img-src ${cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${nonce}">${CSS}</style></head>
<body>
<div class="nat">
${body}
</div>
<script nonce="${nonce}">${SCRIPT}</script>
</body></html>`;
}

const isHeight = (v: unknown): v is number =>
  typeof v === "number" && v >= 0 && v <= 10000;

/** A message from the strip, or null when it is not one we sent or makes no sense for what is on screen. */
export function parseQuizStripMessage(
  raw: unknown,
  model: QuizStripModel,
): QuizStripMessage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { type, n, key, value, attemptId, height, need } = raw as Record<
    string,
    unknown
  >;
  if (type === "lessons") return { type };
  // Every page reports its height, so one the learner chose on the result page is kept.
  if (type === "fit")
    return isHeight(height) && isHeight(need) ? { type, height, need } : null;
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
  if (model.kind === "result") {
    if (type === "retry" && model.canRetry) return { type };
    if (type === "nextLab" && model.next) return { type };
    return null;
  }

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
        ? { type, n: n as number, ...(key === true && { key }) }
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
    case "tipClose":
      return model.tip ? { type } : null;
    default:
      return null;
  }
}
