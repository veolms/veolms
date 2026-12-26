import type { Attempt, AttemptStatus } from "./attempts.ts";
import {
  checkRow,
  checkRows,
  resultsShown,
  type CheckRow,
} from "./check-rows.ts";
import { verdictLines, versionLine } from "./checklist.ts";
import type { AnswerState, HintRow } from "./lab-help.ts";
import { isWin } from "./next-item.ts";
import { escapeHtml as esc } from "./panel-chrome.ts";
import { parseRequestInput, type RequestInput } from "./request-box.ts";
import type { RunState } from "./run-check.ts";

export interface StripModel {
  /** "Lab 3 of 5", when the course outline is known. */
  position?: string;
  title: string;
  /** Already plain text (see plainTask). */
  task: string;
  state: RunState;
  /** The suite's check names, listed while the lab has not been run. */
  checks: string[];
  /** Newest first. */
  attempts: Pick<
    Attempt,
    "n" | "passed" | "total" | "status" | "server" | "results"
  >[];
  /** The attempt shown beside the code, if any. */
  viewing?: number;
  /** The suite's setting, for the rows of an old attempt. */
  showHiddenInputs?: boolean;
  /** What the server's verdict is called: the flavour's display name. */
  displayName?: string;
  /** The logo, inline (see logoSvg). */
  logo: string;
  /** Says Cmd instead of Ctrl. */
  mac: boolean;
  /** At most one tip, above the task. */
  tip?: { id: string; text: string };
  /** Nobody is signed in to the lab's site. */
  signedOut?: boolean;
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
  /** "Ask the class about this": the row, and the post the learner edits once opened. */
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

/** Markdown's inline marks removed. What is inside `code` stays as it is: a learner may copy it. */
const plainInline = (text: string): string =>
  text.replace(
    /(`+)(.+?)\1|!?\[([^\]]*)\]\([^)]*\)|(\*{1,3})(?=\S)(.+?)(?<=\S)\4|(?<!\w)(_{1,3})(?=\S)(.+?)(?<=\S)\6(?!\w)/g,
    (_all, _tick, code, link, _star, strong, _line, em) =>
      code ?? plainInline(link ?? strong ?? em ?? ""),
  );

/** The task's first two lines (or a whole hint) as plain text: markdown symbols removed, code untouched. */
export function plainTask(statement: string, lines = 2): string {
  let fenced = false;
  return statement
    .split(/\r?\n/)
    .map((l) => {
      if (/^\s*(```[^`]*$|~~~)/.test(l)) {
        fenced = !fenced;
        return "";
      }
      return fenced
        ? l.trimEnd()
        : plainInline(l.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "")).trim();
    })
    .filter(Boolean)
    .slice(0, lines)
    .join("\n");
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

/** How far the server's check of an attempt got; a restored copy says nothing. */
const STATUS_WORD: Record<AttemptStatus, string> = {
  waiting: "waiting",
  checking: "checking",
  confirmed: "confirmed",
  different: "different",
  "not-checked": "not checked",
  local: "",
};

/** A past attempt as the history list shows it: an unconfirmed pass never reads as a pass. */
export function attemptItem(
  a: Pick<Attempt, "n" | "at" | "passed" | "total" | "status" | "server">,
  now = Date.now(),
): { label: string; description: string } {
  const { passed, total } = a.server ?? a;
  // A pass the server only took on trust is "saved", as on the attempt page.
  const word =
    a.status === "confirmed" && !a.server?.rerun
      ? "saved"
      : STATUS_WORD[a.status];
  return {
    label: `Attempt ${a.n}: ${passed} of ${total} passed`,
    description: [ago(a.at, now), word].filter(Boolean).join(", "),
  };
}

/** VS Code's own icon shapes: the panels load no font. `label` is what the icon says, where it says something. */
export const icon = (d: string, tone = "", label?: string) =>
  `<svg class="ci${tone && ` ${tone}`}" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}><path d="${d}"/></svg>`;
// The codicons play, pass-filled, error, circle-large, lightbulb, lock, comment-discussion, eye, chevron-right, close and warning.
export const PLAY =
  "M13.23 6.67Q13.71 6.99 13.89 7.49Q14.08 8 13.89 8.51Q13.71 9.01 13.23 9.33L5.23 13.81Q4.75 14.08 4.21 13.97Q3.68 13.87 3.33 13.47Q2.99 13.07 2.99 12.48V3.52Q2.99 2.93 3.33 2.53Q3.68 2.13 4.21 2.03Q4.75 1.92 5.23 2.19ZM4 12.48Q4 12.8 4.24 12.93Q4.48 13.07 4.75 12.96L12.75 8.43Q13.01 8.27 13.01 8Q13.01 7.73 12.75 7.57L4.75 3.04Q4.48 2.93 4.24 3.07Q4 3.2 4 3.52Z";
export const PASSED =
  "M1.01 8Q1.01 6.08 1.95 4.48Q2.88 2.88 4.48 1.95Q6.08 1.01 8 1.01Q9.92 1.01 11.52 1.95Q13.12 2.88 14.05 4.48Q14.99 6.08 14.99 8Q14.99 9.92 14.05 11.52Q13.12 13.12 11.52 14.05Q9.92 14.99 8 14.99Q6.08 14.99 4.48 14.05Q2.88 13.12 1.95 11.52Q1.01 9.92 1.01 8ZM7.36 10.35 11.36 6.35Q11.52 6.19 11.52 6Q11.52 5.81 11.36 5.65Q11.2 5.49 10.99 5.49Q10.77 5.49 10.67 5.65L6.99 9.28L5.33 7.63Q5.23 7.52 5.01 7.52Q4.8 7.52 4.64 7.65Q4.48 7.79 4.48 8Q4.48 8.21 4.64 8.37L6.67 10.35Q6.77 10.51 6.99 10.51Q7.2 10.51 7.36 10.35Z";
export const FAILED =
  "M1.01 8Q1.01 6.08 1.95 4.48Q2.88 2.88 4.48 1.95Q6.08 1.01 8 1.01Q9.92 1.01 11.52 1.95Q13.12 2.88 14.05 4.48Q14.99 6.08 14.99 8Q14.99 9.92 14.05 11.52Q13.12 13.12 11.52 14.05Q9.92 14.99 8 14.99Q6.08 14.99 4.48 14.05Q2.88 13.12 1.95 11.52Q1.01 9.92 1.01 8ZM2.03 8Q2.03 9.65 2.83 11.01Q3.63 12.37 4.99 13.17Q6.35 13.97 8 13.97Q9.65 13.97 11.01 13.17Q12.37 12.37 13.2 11.01Q14.03 9.65 14.03 8Q14.03 6.35 13.2 4.99Q12.37 3.63 11.01 2.8Q9.65 1.97 8 1.97Q6.35 1.97 4.99 2.8Q3.63 3.63 2.83 4.99Q2.03 6.35 2.03 8ZM10.88 10.13Q10.99 10.29 10.99 10.51Q10.99 10.72 10.85 10.85Q10.72 10.99 10.51 10.99Q10.29 10.99 10.13 10.83L8 8.69L5.87 10.83Q5.71 10.99 5.49 10.99Q5.28 10.99 5.15 10.85Q5.01 10.72 5.01 10.51Q5.01 10.29 5.12 10.13L7.31 8L5.12 5.87Q5.01 5.71 5.01 5.49Q5.01 5.28 5.15 5.15Q5.28 5.01 5.49 5.01Q5.71 5.01 5.87 5.17L8 7.31L10.13 5.17Q10.29 5.01 10.51 5.01Q10.72 5.01 10.85 5.15Q10.99 5.28 10.99 5.49Q10.99 5.71 10.83 5.87H10.88L8.69 8Z";
const RING =
  "M11.52 14.03Q10.77 14.51 9.87 14.75Q8.96 14.99 8 14.99Q7.04 14.99 6.13 14.75Q5.23 14.51 4.45 14.05Q3.68 13.6 3.04 12.96Q2.4 12.32 1.95 11.55Q1.49 10.77 1.25 9.87Q1.01 8.96 1.01 8Q1.01 7.04 1.25 6.13Q1.49 5.23 1.95 4.45Q2.4 3.68 3.04 3.04Q3.68 2.4 4.45 1.95Q5.23 1.49 6.13 1.25Q7.04 1.01 8 1.01Q8.96 1.01 9.87 1.25Q10.77 1.49 11.55 1.95Q12.32 2.4 12.96 3.04Q13.6 3.68 14.05 4.45Q14.51 5.23 14.75 6.13Q14.99 7.04 14.99 8Q14.99 8.96 14.75 9.87Q14.51 10.77 14.05 11.55Q13.6 12.32 12.96 12.96Q12.32 13.6 11.52 14.03ZM6.4 2.24Q5.65 2.45 4.99 2.83Q4.32 3.2 3.76 3.76Q3.2 4.32 2.83 4.96Q2.45 5.65 2.24 6.4Q2.03 7.15 2.03 8Q2.03 8.85 2.24 9.6Q2.45 10.35 2.83 11.01Q3.2 11.68 3.76 12.24Q4.32 12.8 4.99 13.17Q5.65 13.55 6.43 13.76Q7.2 13.97 8.03 14Q8.85 14.03 9.6 13.81Q10.35 13.6 11.04 13.17Q11.68 12.8 12.24 12.24Q12.8 11.68 13.17 11.01Q13.55 10.35 13.76 9.6Q14.03 8.8 14.03 8Q14.03 7.2 13.76 6.4Q13.55 5.65 13.17 4.96Q12.8 4.32 12.21 3.79Q11.68 3.2 11.04 2.83Q10.35 2.45 9.6 2.24Q8.8 2.03 8 2.03Q7.2 2.03 6.4 2.24Z";
const BULB =
  "M2.77 6.24Q2.77 4.69 3.52 3.41Q4.27 2.29 5.47 1.65Q6.67 1.01 8.05 1.01Q9.44 1.01 10.64 1.71Q11.84 2.4 12.53 3.6Q13.23 4.8 13.23 6.24Q13.23 7.52 12.75 8.53Q12.43 9.12 11.79 9.87Q11.41 10.29 11.36 10.4L10.45 13.87Q10.29 14.4 9.89 14.69Q9.49 14.99 8.96 14.99H7.04Q6.51 14.99 6.11 14.69Q5.71 14.4 5.55 13.87L4.64 10.4Q4.59 10.29 4.21 9.87Q3.57 9.12 3.25 8.53Q2.77 7.52 2.77 6.24ZM10.4 10.13Q10.45 9.92 10.67 9.65L11.04 9.17Q11.63 8.53 11.84 8.05Q12.27 7.25 12.27 6.24Q12.27 5.12 11.68 4.13Q11.09 3.15 10.13 2.59Q9.17 2.03 8.05 2.03Q6.93 2.03 5.95 2.53Q4.96 3.04 4.35 4Q3.73 4.96 3.73 6.24Q3.73 7.25 4.16 8.05Q4.37 8.53 4.96 9.17L5.33 9.65Q5.55 9.92 5.6 10.13L5.81 10.99H10.19ZM8.96 13.97Q9.17 13.97 9.31 13.89Q9.44 13.81 9.49 13.65L9.92 12H6.08L6.56 13.65Q6.56 13.81 6.69 13.89Q6.83 13.97 7.04 13.97Z";
const LOCK =
  "M8 1.01Q9.23 1.01 10.11 1.89Q10.99 2.77 10.99 4V5.97H12Q12.85 5.97 13.44 6.56Q14.03 7.15 13.97 8L14.03 13.01Q14.03 13.81 13.44 14.4Q12.85 14.99 12 14.99H4Q3.15 14.99 2.59 14.4Q2.03 13.81 2.03 13.01V8Q2.03 7.15 2.59 6.59Q3.15 6.03 4 5.97H5.01V4Q5.01 2.77 5.89 1.89Q6.77 1.01 8 1.01ZM8 1.97Q7.15 1.97 6.56 2.56Q5.97 3.15 6.03 4V5.97H10.03V4Q10.03 3.15 9.44 2.56Q8.85 1.97 8 1.97ZM4 6.99Q3.57 6.99 3.28 7.28Q2.99 7.57 2.99 8V13.01Q2.99 13.39 3.28 13.71Q3.57 14.03 4 14.03L12 13.97Q12.43 13.97 12.72 13.68Q13.01 13.39 13.01 13.01V8Q13.01 7.57 12.72 7.28Q12.43 6.99 12 6.99ZM8 9.01Q8.43 9.01 8.72 9.31Q9.01 9.6 9.01 10Q9.01 10.4 8.72 10.69Q8.43 10.99 8 10.99Q7.57 10.99 7.28 10.69Q6.99 10.4 6.99 10Q6.99 9.6 7.28 9.31Q7.57 9.01 8 9.01Z";
const CHAT =
  "M13.49 6.99Q14.13 6.99 14.56 7.44Q14.99 7.89 14.99 8.48V11.52Q14.99 12.11 14.56 12.56Q14.13 13.01 13.49 13.01H13.01V14.51Q13.01 14.67 12.93 14.77Q12.85 14.88 12.72 14.93Q12.59 14.99 12.48 14.99Q12.37 14.99 12.29 14.96Q12.21 14.93 12.16 14.83L10.29 13.01H8.48Q7.89 13.01 7.44 12.56Q6.99 12.11 6.99 11.52V11.04L4.59 12.8Q4.27 13.07 3.89 13.01Q3.52 12.96 3.25 12.67Q2.99 12.37 2.99 12V10.99Q2.19 10.99 1.6 10.4Q1.01 9.81 1.01 9.01V4Q1.01 3.2 1.6 2.61Q2.19 2.03 2.99 2.03H10.99Q11.84 2.03 12.43 2.61Q13.01 3.2 13.01 4V6.99ZM4 12 6.77 10.03H6.99V8.48Q6.99 7.89 7.44 7.44Q7.89 6.99 8.48 6.99H12V4Q12 3.57 11.71 3.28Q11.41 2.99 10.99 2.99H2.99Q2.61 2.99 2.32 3.28Q2.03 3.57 2.03 4V9.01Q2.03 9.39 2.32 9.71Q2.61 10.03 2.99 10.03H4ZM13.87 11.84Q14.03 11.73 14.03 11.52V8.48Q13.97 8.27 13.84 8.13Q13.71 8 13.49 8H8.48Q8.27 8 8.13 8.13Q8 8.27 8 8.48V11.52Q8 11.73 8.13 11.87Q8.27 12 8.48 12H10.51Q10.61 12 10.69 12.03Q10.77 12.05 10.83 12.16L12 13.28V12.48Q12 12.27 12.13 12.13Q12.27 12 12.48 12H13.49Q13.71 12 13.87 11.84Z";
const EYE =
  "M2.35 8.96Q2.19 8.91 2.11 8.77Q2.03 8.64 2.03 8.48V8.37L2.29 7.68Q2.67 6.88 3.2 6.19Q4 5.23 5.01 4.69Q6.35 4 8 4Q9.65 4 10.99 4.69Q12 5.23 12.8 6.19Q13.33 6.88 13.71 7.68L13.97 8.37Q14.03 8.59 13.92 8.75Q13.81 8.91 13.63 8.96Q13.44 9.01 13.25 8.93Q13.07 8.85 13.01 8.64L12.8 8.11Q12.48 7.41 12.05 6.83Q11.36 6.03 10.51 5.55Q9.39 5.01 8 5.01Q6.61 5.01 5.49 5.55Q4.64 6.03 3.95 6.83Q3.52 7.41 3.2 8.11L2.99 8.64Q2.93 8.85 2.75 8.93Q2.56 9.01 2.35 8.96ZM5.49 9.49Q5.49 8.48 6.24 7.73Q6.99 6.99 8 6.99Q9.01 6.99 9.76 7.73Q10.51 8.48 10.51 9.52Q10.51 10.56 9.76 11.28Q9.01 12 8 12Q6.99 12 6.24 11.28Q5.49 10.56 5.49 9.49ZM8 8Q7.36 8 6.93 8.43Q6.51 8.85 6.51 9.49Q6.51 10.13 6.93 10.56Q7.36 10.99 8 10.99Q8.64 10.99 9.07 10.56Q9.49 10.13 9.49 9.49Q9.49 8.85 9.07 8.43Q8.64 8 8 8Z";
const RIGHT =
  "M6.13 3.84Q5.97 3.68 5.97 3.49Q5.97 3.31 6.13 3.15Q6.29 2.99 6.51 2.99Q6.72 2.99 6.83 3.15L11.36 7.63Q11.52 7.79 11.52 8Q11.52 8.21 11.36 8.37L6.83 12.85Q6.72 13.01 6.51 13.01Q6.29 13.01 6.13 12.85Q5.97 12.69 5.97 12.48Q5.97 12.27 6.13 12.16L10.29 8Z";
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
.nat .task{white-space:pre-line}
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
.nat .req{border-top:1px solid var(--vscode-panel-border);padding-top:8px}
.nat .req summary{cursor:pointer;font-size:11px;font-weight:600}
.nat .req .line{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}
.nat select{justify-self:start;max-width:100%;height:26px;background:var(--vscode-dropdown-background);color:var(--vscode-dropdown-foreground);border:1px solid var(--vscode-dropdown-border);border-radius:4px;font:inherit}
.nat .req input,.nat .req textarea{background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-widget-border));border-radius:4px;padding:3px 8px;font:12px var(--vscode-editor-font-family)}
.nat .req input{flex:1;min-width:80px;height:26px}
.nat .req textarea{width:100%;height:56px;margin-top:8px;resize:vertical}
.nat .reply{margin:8px 0 0;padding:6px 8px;max-height:140px;overflow:auto;white-space:pre-wrap;word-break:break-all;font:12px/1.5 var(--vscode-editor-font-family);background:var(--vscode-editor-background);border:1px solid var(--vscode-widget-border,var(--vscode-contrastBorder,transparent));border-radius:4px}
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

/** Says, once per page load, how wide the panel and the window are (inside a webview only outerWidth is the whole window's). */
export const SIZE_SCRIPT = `vs.postMessage({type:"size",width:window.innerWidth,windowWidth:window.outerWidth});`;

const SCRIPT = `const vs=acquireVsCodeApi();
${SIZE_SCRIPT}
document.addEventListener("click",e=>{const b=e.target.closest("[data-type]");if(!b||b.disabled)return;const m={type:b.dataset.type};if(b.dataset.n)m.n=Number(b.dataset.n);vs.postMessage(m)});
const q=i=>document.getElementById(i);
// Ctrl+Enter from anywhere else in the page runs the check and leaves the keyboard here; the boxes below stop it before it gets this far.
document.addEventListener("keydown",e=>{if(e.key!=="Enter"||!(e.ctrlKey||e.metaKey))return;const r=q("run");if(!r||r.disabled)return;e.preventDefault();e.stopPropagation();vs.postMessage({type:"run"})});
// The page's own memory across a redraw: where the caret was, which button had the keyboard, whether the post box was already opened.
${KEEP_FOCUS}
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
      ? `<span class="pass">running on port ${Number(r.port)}</span> <button class="link" data-type="serverStop">Stop</button>`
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
<div class="line"><span class="dim">Your server:</span> ${status}</div>
${r.note ? `<div class="dim">${esc(r.note)}</div>` : ""}
<div class="line"><select id="method" aria-label="Method">${opt("GET")}${opt("POST")}</select><input id="path" aria-label="Path" value="${esc(r.path)}"><button class="btn" id="send"${r.running && !r.busy ? "" : " disabled"}>${r.busy ? "Sending…" : "Send"}</button></div>
<textarea id="body" aria-label="Body"${r.method === "POST" ? "" : " hidden"}>${esc(r.body)}</textarea>
${shown ? `<pre class="reply" id="reply">${esc(shown)}</pre>` : ""}
</details>`;
}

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

function checkLine(r: CheckRow, i: number, entry?: string): string {
  const where =
    r.at &&
    (r.at.file === entry
      ? `Line ${r.at.line}`
      : `${r.at.file}, line ${r.at.line}`);
  const said =
    r.reason && where
      ? `${r.reason}${/[.…!?]$/.test(r.reason) ? "" : "."} ${where}`
      : (r.reason ?? where);
  return row(
    r.passed ? icon(PASSED, "pass", "Passed") : icon(FAILED, "fail", "Failed"),
    `${esc(r.name)}${said ? `<small>${esc(said)}</small>` : ""}`,
    r.at && `data-type="jump" data-n="${i}"`,
  );
}

const lockedHint = ({ n, left = 0, counted }: HintRow) => {
  const tries = left === 1 ? "try" : "tries";
  return n === 1
    ? `A hint opens after ${left} ${counted ? "more " : ""}wrong ${tries}`
    : `Hint ${n} opens after ${left} more ${tries}`;
};

function helpSide({ help, win, request, ask }: StripModel): string {
  const quiet = (d: string) => icon(d, "quiet");
  const dim = (words: string) => `<span class="dim">${esc(words)}</span>`;
  const more = icon(RIGHT, "quiet");
  const rows: string[] = [];
  // A pass shows only what is worth seeing next: no hints.
  if (!win)
    for (const h of help?.hints ?? [])
      rows.push(
        h.body !== undefined
          ? row(quiet(BULB), esc(plainTask(h.body, Infinity)))
          : row(quiet(LOCK), dim(lockedHint(h))),
      );
  const a = help?.answer;
  if (a?.state === "ready")
    rows.push(
      row(
        quiet(EYE),
        win ? "Compare with the answer" : "See the answer beside your code",
        'data-type="answer"',
        more,
      ),
    );
  else if (!win && a?.state === "offline")
    rows.push(
      row(quiet(LOCK), dim("See the answer (needs the internet)"), "disabled"),
    );
  else if (!win && a?.state === "locked")
    rows.push(row(quiet(LOCK), dim(a.reason.replace(/\.$/, ""))));
  if (help?.note) rows.push(row('<span class="ci"></span>', dim(help.note)));
  const askRow = ask?.canAsk
    ? row(quiet(CHAT), "Ask the class about this", 'data-type="ask"', more)
    : "";
  // A Node lab's request box sits above the question to the class.
  const box = request ? requestBox(request) : "";
  if (askRow && !box) rows.push(askRow);
  const head =
    rows.length || askRow ? `<h2>${win ? "Want more?" : "Help"}</h2>` : "";
  const after = box && askRow ? list([askRow]) : "";
  return head || box
    ? `<div class="col side">${head}${list(rows)}${box}${after}</div>`
    : "";
}

/** The open "Ask the class about this": the post to edit on the left, who sees it on the right. */
function askBody(a: NonNullable<StripModel["ask"]>): string {
  const left = a.posted
    ? `<h2>Ask the lesson discussion</h2>
<p>Posted on the lesson's discussion.</p>
<div class="btns"><button class="btn" data-type="askOpen">Open it</button><button class="btn second" data-type="askDiscard">Done</button></div>`
    : `<h2>Ask the lesson discussion</h2>
<label class="dim" for="askText">Your post (you can edit it)</label>
<textarea class="post" id="askText" maxlength="${ASK_LIMIT}"${a.busy ? " readonly" : ""}>${esc(a.text)}</textarea>
${a.error ? `<div class="err" role="alert">${esc(a.error)}</div>` : ""}
<div class="btns"><button class="btn" data-type="askSend"${a.busy ? " disabled" : ""}>${a.busy ? "Posting…" : "Post to the discussion"}</button><button class="btn second" data-type="askDiscard">Cancel</button></div>`;
  return `<div class="cols">
<div class="col">
${left}
</div>
<div class="col side">
<h2>Who sees it</h2>
<p class="dim">Everyone in this course who opens the lesson's discussion.</p>
</div>
</div>`;
}

type Finished = Extract<RunState, { phase: "finished" }>;

/** The server's words for how far its check got; "" when there is nothing to say. */
function serverSays(
  status: AttemptStatus,
  localPassed: boolean,
  name: string,
  server?: Attempt["server"],
): string {
  const [said = ""] = verdictLines({
    status,
    name,
    localPassed,
    // The first line, the only one used, has no attempt number or files in it.
    attempt: 0,
    files: [],
    showHiddenInputs: false,
    server,
  });
  return said;
}

/** "Both checks passed. Confirmed by ProCodrr.": who says so only once the server has. */
function passedLine(s: Finished, name: string): string {
  const total = s.server?.total ?? s.report.results.length;
  const said =
    total === 1
      ? "The check passed."
      : total === 2
        ? "Both checks passed."
        : `All ${total} checks passed.`;
  // Only drawn for a win: every check passed here too.
  const by =
    s.status === "confirmed" ? serverSays(s.status, true, name, s.server) : "";
  return by ? `${said} ${by}.` : said;
}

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

function labBody(model: StripModel): string {
  const name = model.displayName ?? "ProCodrr";
  const { state, viewing } = model;
  // A restored ("local") attempt is a copy, never a run: it has no result to show.
  const newest = model.attempts.find((a) => a.status !== "local");
  const old = model.attempts.find((a) => a.n === viewing);
  const looking = viewing !== undefined;

  const task = looking
    ? `<p role="status">You are looking at attempt ${Number(viewing)}.</p>`
    : state.phase === "finished" && isWin(state)
      ? `<p role="status">${esc(passedLine(state, name))}</p>`
      : `<p class="task">${model.task ? `${esc(model.task)} ` : ""}<button class="link" data-type="task">Read the whole task</button></p>`;

  const run = (words: string, second = false) =>
    button('id="run" data-type="run"', words, second);
  const key = model.mac ? "Cmd" : "Ctrl";
  const actions = looking
    ? [
        button(
          `data-type="restore" data-n="${Number(viewing)}"`,
          "Restore this code",
          false,
        ),
        button('data-type="back"', "Back to your code"),
      ]
    : state.phase === "running"
      ? [
          button(
            'id="run" disabled',
            `Checking… ${state.done} of ${state.total}`,
            false,
          ),
        ]
      : model.win && model.next
        ? [
            button(
              'data-type="next"',
              `Next lab: ${esc(model.next.title)}`,
              false,
            ),
            run("Run again", true),
          ]
        : [run(`${icon(PLAY)}Run &amp; check <kbd>${key}+Enter</kbd>`)];
  actions.push(button('data-type="lessons"', "All lessons"));
  if (
    !looking &&
    model.request &&
    (state.phase === "finished" || state.phase === "stopped")
  )
    actions.push(
      `<button class="link" data-type="output">See the output</button>`,
    );

  let rows: CheckRow[] = [];
  // Names only: not run yet, or running now.
  let pending: string[] = [];
  if (looking)
    rows = old
      ? resultsShown(old.status, old.results, old.server).map((r) =>
          checkRow(r, model.showHiddenInputs ?? false),
        )
      : [];
  else if (state.phase === "finished") rows = checkRows(state);
  else if (state.phase === "running" || !newest) pending = model.checks;

  const result: string[] = [];
  const sayStatus = (status: AttemptStatus, localPassed: boolean) => {
    const said = serverSays(status, localPassed, name);
    // "Confirmed" and "Saved" are said with the pass itself, above.
    if (said && status !== "confirmed")
      result.push(
        note(
          model.signedOut && status === "not-checked"
            ? `Sign in to ${name} to have this checked there.`
            : said,
          status !== "checking",
        ),
      );
  };
  if (!looking && state.phase === "stopped") {
    result.push(note(state.message));
    if (state.link)
      result.push(
        `<button class="link" data-type="link">${esc(state.link.label)}</button>`,
      );
  } else if (!looking && state.phase === "finished") {
    sayStatus(
      state.status,
      state.report.results.length > 0 &&
        state.report.results.every((r) => r.passed),
    );
    const version =
      state.status === "different" &&
      versionLine(name, state.localNode, state.server?.nodeVersion);
    if (version) result.push(note(version));
  } else if (!looking && state.phase === "idle" && newest) {
    // After a reload only the counts are left: they must not read as a confirmed pass.
    sayStatus(
      newest.status,
      newest.total > 0 && newest.passed === newest.total,
    );
  }
  // No rows to tell it (a reloaded window, pruned details): the count does.
  const counted = looking
    ? old
    : state.phase === "finished"
      ? (state.server ?? {
          passed: state.report.results.filter((r) => r.passed).length,
          total: state.report.results.length,
        })
      : state.phase === "idle"
        ? newest
        : undefined;
  if (!rows.length && !pending.length && counted) {
    const { passed, total } =
      "server" in counted ? (counted.server ?? counted) : counted;
    result.push(
      `<p>${passed} of ${total} ${total === 1 ? "check" : "checks"} passed</p>`,
    );
  }

  const lines = [
    ...rows.map((r, i) =>
      checkLine(r, i, state.phase === "finished" ? state.entry : undefined),
    ),
    ...pending.map((n) => row(icon(RING, "quiet", "Not run yet"), esc(n))),
  ];
  const side = helpSide(model);
  return `${whoLine(model.logo, model.title, model.position)}
${tipBox(model.tip)}
<div class="cols${side ? "" : " one"}">
<div class="col">
${task}
<div class="btns">${actions.join("")}</div>
${result.length ? `<div class="result" role="status">${result.join("")}</div>` : ""}
${list(lines)}
</div>
${side}
</div>`;
}

export function stripHtml(
  model: StripModel,
  nonce: string,
  cspSource: string,
): string {
  const policy = `default-src 'none'; img-src ${cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<style nonce="${nonce}">${CSS}</style></head>
<body>
<div class="nat">
${model.ask?.open ? askBody(model.ask) : labBody(model)}
</div>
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
        | "lessons"
        | "output"
        | "link"
        | "tipClose"
        | "serverStart"
        | "serverStop"
        | "ask"
        | "askSend"
        | "askDiscard"
        | "askOpen";
    }
  /** The post as typed, kept so a redraw does not lose it. */
  | { type: "askText"; text: string }
  /** "jump" names a row by its place in the list, "restore" an attempt by its number. */
  | { type: "jump" | "restore"; n: number }
  /** "draft" is what is typed in the request box, kept so a redraw does not lose it. */
  | { type: "send"; input: RequestInput }
  | { type: "draft"; input: RequestInput; open?: boolean }
  /** A send the box cannot make (bad path, too much text): the strip says why. */
  | { type: "refused" }
  | { type: "size"; width: number; windowWidth: number };

/** A message from the strip, or undefined when it is not one we sent (or names an attempt or a row that does not exist). */
export function parseStripMessage(
  m: unknown,
  knownAttempts: number[],
  rows: number,
): StripMessage | undefined {
  if (typeof m !== "object" || m === null) return undefined;
  const { type, n, input, open, text, width, windowWidth } = m as {
    type?: unknown;
    width?: unknown;
    windowWidth?: unknown;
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
    type === "lessons" ||
    type === "output" ||
    type === "link" ||
    type === "tipClose" ||
    type === "ask" ||
    type === "askSend" ||
    type === "askDiscard" ||
    type === "askOpen"
  )
    return { type };
  if (type === "size")
    return Number.isFinite(width) && Number.isFinite(windowWidth)
      ? { type, width: width as number, windowWidth: windowWidth as number }
      : undefined;
  if (type === "askText")
    return typeof text === "string" && text.length <= ASK_LIMIT
      ? { type, text }
      : undefined;
  if (!Number.isInteger(n)) return undefined;
  if (type === "jump" && (n as number) >= 0 && (n as number) < rows)
    return { type, n: n as number };
  if (type === "restore" && knownAttempts.includes(n as number))
    return { type, n: n as number };
  return undefined;
}
