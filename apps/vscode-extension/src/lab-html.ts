/**
 * The lab screen on the right: what goes inside `#app`. Pure: data in, HTML
 * text out. Every text is escaped, and nothing sets a style attribute.
 * `data-type` is a press for the extension; `data-tab` and `data-open` stay in
 * the page. `continue` opens `next`, the next unfinished lab; `prev` and `next`
 * open the neighbours.
 */

import type { Attempt, AttemptStatus } from "./attempts.ts";
import {
  checkRow,
  checkRows,
  resultsShown,
  type CheckRow,
} from "./check-rows.ts";
import { verdictLines, versionLine } from "./checklist.ts";
import { FLAVOUR } from "./flavour.ts";
import type { AnswerState, HintRow } from "./lab-help.ts";
import type { BarLab, labPlace } from "./labs-list.ts";
import { isWin } from "./next-item.ts";
import { escapeHtml as esc, svg } from "./panel-chrome.ts";
import type { RunState } from "./run-check.ts";
import { taskHtml } from "./task-html.ts";

export type LabModel = {
  title: string;
  /** The statement as written (see taskHtml). */
  task: string;
  kind: "function" | "node";
  state: RunState;
  /** The suite's check names, listed while the lab has not been run. */
  checks: string[];
  /** Newest first. */
  attempts: Pick<
    Attempt,
    "n" | "at" | "passed" | "total" | "status" | "server" | "results"
  >[];
  /** The attempt shown beside the code, if any. */
  viewing?: number;
  /** The suite's setting, for the rows of an old attempt. */
  showHiddenInputs?: boolean;
  /** What the server's verdict is called: the flavour's display name. */
  displayName?: string;
  /** Says Cmd instead of Ctrl. */
  mac: boolean;
  /** At most one tip, above the task. */
  tip?: { id: string; text: string };
  /** Nobody is signed in to the lab's site. */
  signedOut?: boolean;
  /** Hints and the answer button. Left out, the lab's checks are not read yet. */
  help?: {
    hints: HintRow[];
    answer?: AnswerState;
    /** Why a click did nothing, e.g. "The answer opens when you pass." */
    note?: string;
  };
  /** "Ask the class about this": the button, and the post the learner edits once opened. */
  ask?: {
    canAsk: boolean;
    open: boolean;
    text: string;
    busy?: boolean;
    error?: string;
    posted?: { threadId: string };
  };
  /** "Try it", only for a Node lab: the learner's own server and what they typed. */
  request?: {
    running: boolean;
    listening?: boolean;
    port?: number;
    note?: string;
    method: "GET" | "POST";
    path: string;
    body: string;
    open?: boolean;
    /** Plain lines of the server's reply: shown escaped and cut. */
    reply?: string[];
    busy?: boolean;
  };
  place?: ReturnType<typeof labPlace>;
  /** The left bar is on screen. */
  barShown: boolean;
  /** The next unfinished lab, only with a win. */
  next?: { courseId: string; lab: BarLab };
  /** Nothing left: every lab passed, or every one that runs in VS Code. */
  allDone?: "all" | "here";
};

type Finished = Extract<RunState, { phase: "finished" }>;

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

const lockedHint = ({ n, left = 0, counted }: HintRow) => {
  const tries = left === 1 ? "try" : "tries";
  return n === 1
    ? `A hint opens after ${left} ${counted ? "more " : ""}wrong ${tries}`
    : `Hint ${n} opens after ${left} more ${tries}`;
};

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

/** The most the post box takes: a little over what a question can hold. */
export const ASK_LIMIT = 30_000;

const press = (attrs: string, cls: string, inner: string) =>
  `<button type="button" class="${cls}" ${attrs}>${inner}</button>`;

/** A button with no word on it: its name is for screen readers and the tooltip. */
const iconButton = (attrs: string, name: string, icon: string) =>
  `<button type="button" ${attrs} class="btn icon" aria-label="${name}" title="${name}">${icon}</button>`;

const nameOf = (m: LabModel) => m.displayName ?? FLAVOUR.displayName;

const checksWord = (n: number) => (n === 1 ? "check" : "checks");

const title = (words: string) => `<h2 class="t">${words}</h2>`;

const score = (passed: number, total: number) =>
  title(`${passed} of ${total} ${checksWord(total)} passed`) +
  bits(passed, total);

// Past this many, the gaps alone are wider than a narrow panel.
const bits = (passed: number, total: number) =>
  `<div class="bits${total > 30 ? " many" : ""}" aria-hidden="true">${Array.from({ length: total }, (_, i) => (i < passed ? '<i class="y"></i>' : "<i></i>")).join("")}</div>`;

const output = press('data-type="output"', "link", "See the output");

function head(m: LabModel): string {
  const other = (
    type: "prev" | "next",
    name: string,
    icon: "left" | "right",
    lab?: BarLab,
  ) =>
    iconButton(
      `data-type="${type}"${lab ? "" : " disabled"}`,
      name,
      svg(icon, 18),
    );
  return `<div class="head">${iconButton('data-type="labs"', m.barShown ? "Hide my labs" : "Show my labs", svg("sidebar", 20))}<div><h1 title="${esc(m.title)}">${esc(m.title)}</h1>${m.place ? `<p>Lab ${m.place.n} of ${m.place.total}</p>` : ""}</div><nav aria-label="Other labs">${other("prev", "Previous lab", "left", m.place?.prev)}${other("next", "Next lab", "right", m.place?.next)}</nav></div>`;
}

const tip = (m: LabModel) =>
  m.tip
    ? `<div class="tip">${svg("bulb", 22, "now")}<p>${esc(m.tip.text)}</p>${iconButton('data-type="tipClose"', "Close this tip", svg("close", 18))}</div>`
    : "";

const lockedRow = (words: string) =>
  `<div class="locked">${svg("lock", 24)}<span>${esc(words)}</span></div>`;

const acts = (buttons: string) => `<div class="acts">${buttons}</div>`;

/** The answer, as its state has it today. After a pass only what can be pressed is shown. */
function answerRow(m: LabModel): string {
  const a = m.help?.answer;
  const won = passed(m);
  if (a?.state === "ready")
    return acts(
      press(
        'data-type="answer"',
        "btn",
        `${svg("eye", 22, "lab-tone")}<span>${won ? "Compare with the answer" : "See the answer beside your code"}</span>`,
      ),
    );
  if (won) return "";
  if (a?.state === "offline")
    return lockedRow("See the answer (needs the internet)");
  return a?.state === "locked" ? lockedRow(a.reason.replace(/\.$/, "")) : "";
}

/** "Ask the class": the button, the post being written, or the post once sent. */
function askPart(a: LabModel["ask"]): string {
  if (!a?.open)
    return a?.canAsk
      ? acts(
          press(
            'data-type="ask"',
            "btn",
            `${svg("chat", 22, "talk")}<span>Ask the class about this</span>`,
          ),
        )
      : "";
  if (a.posted)
    return `<p>Posted on the lesson's discussion.</p>${acts(press('data-type="askOpen"', "btn", "Open it") + press('data-type="askDiscard"', "btn", "Done"))}`;
  return `<label class="f" for="askText">Your post (you can edit it)</label><textarea class="i words" id="askText" maxlength="${ASK_LIMIT}"${a.busy ? " readonly" : ""}>${esc(a.text)}</textarea><p class="sec">Who sees it: Everyone in this course who opens the lesson's discussion.</p>${a.error ? `<p class="err" role="alert">${esc(a.error)}</p>` : ""}${acts(
    press(
      `data-type="askSend"${a.busy ? " disabled" : ""}`,
      "btn white",
      a.busy ? "Posting…" : "Post to the discussion",
    ) + press('data-type="askDiscard"', "btn", "Cancel"),
  )}`;
}

function helpPane(m: LabModel): string {
  const hints = m.help?.hints ?? [];
  const list = hints
    .map((h) =>
      h.body === undefined
        ? lockedRow(lockedHint(h))
        : `<div class="card hint-card">${svg("signpost", 26, "hint")}<div><b>Hint ${h.n}</b><p class="sec pre">${esc(plainTask(h.body, Infinity))}</p></div></div>`,
    )
    .join("");
  // Without `help` the lab's checks are not read yet, so nothing is known about hints.
  const none = m.help ? "<p>This lab has no hints.</p>" : "";
  return `<div class="col">${hints.length ? title("Stuck? Start with a hint") + list : none}${answerRow(m)}${askPart(m.ask)}</div>`;
}

/** One try: a press opens its checks and the way to see its code. */
function tryRow(m: LabModel, a: LabModel["attempts"][number]): string {
  // A restored ("local") attempt is a copy of the code, never a run: no score, no checks.
  const copy = a.status === "local";
  const { passed, total } = a.server ?? a;
  // Only a pass the server has confirmed looks like one.
  const mark =
    !copy && passed < total
      ? "fail"
      : a.status === "confirmed" && total > 0
        ? "pass"
        : "dot";
  const words = [attemptItem(a).description, copy && "copy of your code"]
    .filter(Boolean)
    .join(", ");
  const checks = copy
    ? ""
    : resultsShown(a.status, a.results, a.server)
        .map((r) => {
          const row = checkRow(r, m.showHiddenInputs ?? false);
          const as = row.passed ? "pass" : "fail";
          return `<div class="chk">${svg(as, 24, as)}<span><span class="sr">${row.passed ? "Passed" : "Failed"}: </span>${esc(row.name)}</span></div>`;
        })
        .join("");
  const open = m.viewing === a.n;
  const ways = open
    ? press(
        `data-type="restore" data-n="${a.n}"`,
        "btn white",
        "Use this code again",
      ) + press('data-type="back"', "btn", "Back to my code")
    : press(
        `data-type="compare" data-n="${a.n}"`,
        "btn",
        "Compare with my code",
      );
  return `<div><button type="button" class="chk try" data-open="try-${a.n}" aria-expanded="${open}">${svg(mark, 24, mark)}<span><b>Try ${a.n}</b><small>${esc(words)}</small></span>${copy ? "" : `<em>${passed} of ${total} passed</em>`}${svg("right", 14, "caret")}</button><div class="more"${open ? "" : " hidden"}>${checks}${acts(ways)}</div></div>`;
}

const triesPane = (m: LabModel) =>
  `<div class="col">${title("My tries")}${
    m.attempts.length
      ? `<div class="checks">${m.attempts.map((a) => tryRow(m, a)).join("")}</div>`
      : '<p class="sec">No tries yet. Press Run, and each try is kept here.</p>'
  }</div>`;

/** The reply box shows at most this many characters of what the learner's server said. */
const REPLY_SHOWN = 2000;

/** A reply under its status; a refusal or a failure is one plain line. */
function replyPart(lines: string[]): string {
  const [first = "", ...rest] = lines;
  const status = /^(\d{3}) /.exec(first)?.[1];
  if (!status) return first ? `<p class="note">${esc(first)}</p>` : "";
  const text = rest.join("\n");
  const shown =
    text.length > REPLY_SHOWN
      ? `${text.slice(0, REPLY_SHOWN)}\n(Showing the first ${REPLY_SHOWN} characters.)`
      : text;
  return `<div><h3>Reply, status ${status}</h3><div class="out" id="reply">${esc(shown || "(nothing)")}</div></div>`;
}

/** "Try it": Send starts the server by itself, so there is no Start button. */
function serverPane(r: LabModel["request"]): string {
  if (!r) return "";
  const option = (method: string) =>
    `<option value="${method}"${r.method === method ? " selected" : ""}>${method}</option>`;
  const [first = ""] = r.reply ?? [];
  const status = /^(\d{3}) /.exec(first)?.[1];
  const said = status ? `Reply, status ${status}` : first;
  return `<div class="col" data-reply="${esc(said)}">${title("Try your server")}<p class="sec">Send it a request and see the reply. Your server starts by itself.</p><div class="address"><select class="i" id="method" aria-label="Method">${option("GET")}${option("POST")}</select><input class="i" id="path" aria-label="Address" value="${esc(r.path)}"></div><label class="f"${r.method === "POST" ? "" : " hidden"}>What to send<textarea class="i" id="body" rows="3">${esc(r.body)}</textarea></label>${acts(
    press(
      `id="send"${r.busy ? " disabled" : ""}`,
      "btn white",
      `${svg("send", 20)}<span>${r.busy ? "Sending…" : "Send"}</span>`,
    ) +
      (r.running ? press('data-type="serverStop"', "btn", "Stop server") : ""),
  )}${r.note ? `<p class="note">${esc(r.note)}</p>` : ""}${replyPart(r.reply ?? [])}</div>`;
}

/** The task box: a tab for each pane, and the panes. */
function tabs(m: LabModel): string {
  const list: [string, string, string][] = [
    ["task", "Task", taskHtml(m.task)],
    ["help", "Help", helpPane(m)],
    ["tries", "My tries", triesPane(m)],
    ...(m.kind === "node"
      ? [
          ["server", "Try it", serverPane(m.request)] as [
            string,
            string,
            string,
          ],
        ]
      : []),
  ];
  return `<div class="tabs">${list.map(([tab, words]) => `<button type="button" data-tab="${tab}" aria-pressed="${tab === "task"}">${words}</button>`).join("")}</div>${list.map(([tab, , pane]) => `<div class="scroll" data-pane="${tab}"${tab === "task" ? "" : " hidden"}>${pane}</div>`).join("")}`;
}

const waiting = (names: string[]) =>
  `<div class="checks two">${names.map((n) => `<div class="chk wait">${svg("dot", 24, "dot")}<span>${esc(n)}</span></div>`).join("")}</div>`;

const lineButton = (r: CheckRow, i: number, entry: string) =>
  r.at
    ? press(
        `data-type="jump" data-n="${i}"`,
        "btn",
        `${svg("crosshair", 20)}<span>Show line ${r.at.line}${r.at.file === entry ? "" : ` of ${esc(r.at.file)}`}</span>`,
      )
    : "";

/** What was called, wanted and given; else the check's own message. */
function details(r: CheckRow, node: boolean): string {
  const [sent, want, got] = node
    ? ["We sent", "Should reply", "You replied"]
    : ["We called", "Should return", "You returned"];
  const pairs = [
    [sent, r.sent, ""],
    [want, r.want, " want"],
    // A pass needs no "nothing": only a value that was wanted can be missing.
    [got, r.got ?? (r.want === undefined ? undefined : "nothing"), " got"],
  ].filter((p): p is string[] => p[1] !== undefined);
  const table = pairs.length
    ? `<dl class="diff">${pairs.map(([word, value, tone]) => `<dt>${word}</dt><dd><div class="out${tone}">${esc(value!)}</div></dd>`).join("")}</dl>`
    : "";
  // With an expected value the reason only says it again.
  return (
    table + (r.want === undefined && r.reason ? `<p>${esc(r.reason)}</p>` : "")
  );
}

/** One check in the list: it opens when there is something to show. */
function checkLine(r: CheckRow, i: number, m: LabModel, s: Finished): string {
  const mark = r.passed ? "pass" : "fail";
  const body = `${svg(mark, 24, mark)}<span><span class="sr">${r.passed ? "Passed" : "Failed"}: </span>${esc(r.name)}</span>`;
  const inside = details(r, m.kind === "node") + lineButton(r, i, s.entry);
  return inside
    ? `<div><button type="button" class="chk" data-open="${i}" aria-expanded="false">${body}${svg("right", 14, "caret")}</button><div class="more" hidden>${inside}</div></div>`
    : `<div class="chk">${body}</div>`;
}

/** The first failing check, open, with the ways on. */
function card(r: CheckRow, i: number, m: LabModel, s: Finished): string {
  const acts =
    lineButton(r, i, s.entry) +
    (m.help?.hints.length
      ? press(
          'data-tab="help"',
          "btn",
          `${svg("signpost", 22, "hint")}<span>Get a hint</span>`,
        )
      : "");
  return `<div class="card"><div class="name">${svg("fail", 26, "fail")}<span><span class="sr">Failed: </span>${esc(r.name)}</span></div>${details(r, m.kind === "node")}${acts ? `<div class="acts">${acts}</div>` : ""}</div>`;
}

/** How far the server's check got, where the screen does not already say it. */
function said(
  m: LabModel,
  status: Finished["status"],
  localPassed: boolean,
): string {
  const name = nameOf(m);
  const words = serverSays(status, localPassed, name);
  if (!words || status === "confirmed") return "";
  return `<p class="note">${esc(
    m.signedOut && status === "not-checked"
      ? `Sign in to ${name} to have this checked there.`
      : words,
  )}</p>`;
}

const localPass = (s: Finished) =>
  s.report.results.length > 0 && s.report.results.every((r) => r.passed);

/** Passed here, and nothing says otherwise. Signed out, nothing ever will. */
export const passedHere = (state: RunState, signedOut?: boolean): boolean =>
  state.phase === "finished" &&
  (isWin(state) ||
    (!!signedOut && state.status === "not-checked" && localPass(state)));

const passed = (m: LabModel): boolean => passedHere(m.state, m.signedOut);

/** Where the pass is now: "saved" only once the server has confirmed it. */
function savedLine(m: LabModel, s: Finished, total: number): string {
  if (s.status === "confirmed") {
    const all =
      total === 1
        ? "The check"
        : total === 2
          ? "Both checks"
          : `All ${total} checks`;
    return `${all} passed. It is saved to your course.`;
  }
  if (s.status === "checking")
    return `Passed on your computer. ${nameOf(m)} is checking it now.`;
  if (s.status === "waiting")
    return "Passed on your computer. It goes up when you are back online.";
  return "Passed on your computer. Sign in to save it.";
}

/** Old server results keep their count but not their rows. */
const counted = (s: Finished, rows: CheckRow[]) =>
  rows.length
    ? { passed: rows.filter((r) => r.passed).length, total: rows.length }
    : (s.server ?? {
        passed: s.report.results.filter((r) => r.passed).length,
        total: s.report.results.length,
      });

function finished(m: LabModel, s: Finished): string {
  const rows = checkRows(s);
  const count = counted(s, rows);
  const list = (skip?: number) =>
    rows.length
      ? `<div class="checks">${rows.map((r, i) => (i === skip ? "" : checkLine(r, i, m, s))).join("")}</div>`
      : "";
  if (passed(m))
    return `<div class="col"><div class="won">${svg("pass", 46, "pass")}<div>${title("Lab passed")}<p class="sec">${esc(savedLine(m, s, count.total))}</p></div></div>${bits(count.total, count.total)}${list()}${output}</div>`;
  const first = rows.findIndex((r) => !r.passed);
  const version =
    s.status === "different" &&
    versionLine(nameOf(m), s.localNode, s.server?.nodeVersion);
  return `<div class="col">${score(count.passed, count.total)}${said(m, s.status, localPass(s))}${version ? `<p class="note">${esc(version)}</p>` : ""}${first < 0 ? "" : card(rows[first]!, first, m, s)}${list(first)}${output}</div>`;
}

function results(m: LabModel): string {
  const { state } = m;
  if (state.phase === "finished") return finished(m, state);
  if (state.phase === "running")
    return `<div class="col">${title("Checking your code…")}${waiting(m.checks)}</div>`;
  if (state.phase === "stopped")
    return `<div class="col"><p>${esc(state.message)}</p>${state.link ? press('data-type="link"', "link", esc(state.link.label)) : ""}${output}</div>`;
  // A restored ("local") attempt is a copy, never a run.
  const newest = m.attempts.find((a) => a.status !== "local");
  if (newest) {
    // After a reload only the counts are left: they must not read as a confirmed pass.
    const { passed, total } = newest.server ?? newest;
    return `<div class="col">${score(passed, total)}${said(m, newest.status, newest.total > 0 && newest.passed === newest.total)}</div>`;
  }
  const n = m.checks.length;
  return n
    ? `<div class="col">${title(`${n} ${checksWord(n)} to pass`)}${waiting(m.checks)}</div>`
    : "";
}

/** What a new run or result is told apart by, and what is read out for it. */
function news(m: LabModel): { run: string; say: string } {
  const { state } = m;
  if (state.phase === "running")
    return { run: "running", say: "Checking your code" };
  if (state.phase === "stopped")
    return { run: `stopped ${state.message}`, say: state.message };
  if (state.phase !== "finished") return { run: "", say: "" };
  const run = `run ${state.attempt.n}`;
  if (passed(m)) return { run, say: "Lab passed" };
  const rows = checkRows(state);
  const { passed: ok, total } = counted(state, rows);
  const first = rows.find((r) => !r.passed);
  return {
    run,
    say: `${ok} of ${total} ${checksWord(total)} passed${first ? `. Fix this one: ${first.name}` : ""}`,
  };
}

/** The row between the two boxes. Run has the id the page sends the keyboard to. */
function runRow(m: LabModel): string {
  const run = (words: string, off = "") =>
    press(
      `id="run" data-type="run"${off}`,
      "big",
      `${svg("play", 24)}<span>${words}</span><small>${m.mac ? "Cmd" : "Ctrl"} + Enter</small>`,
    );
  if (passed(m)) {
    const again = press('id="run" data-type="run"', "btn tall", "Run again");
    if (m.next)
      return (
        press(
          'data-type="continue"',
          "big next",
          `${svg("skip", 22)}<span>Next: ${esc(m.next.lab.title)}</span>`,
        ) + again
      );
    if (m.allDone)
      return `<p class="alldone">${svg("pass", 26, "pass")}You passed every lab${m.allDone === "here" ? " you can do in VS Code" : ""}</p>${again}`;
    return run("Run again");
  }
  return (
    (m.state.phase === "running" ? run("Checking", " disabled") : run("Run")) +
    (m.help?.hints.length
      ? press(
          'data-tab="help"',
          "btn tall",
          `${svg("signpost", 24, "hint")}<span>Hint</span>`,
        )
      : "")
  );
}

export function labHtml(m: LabModel): string {
  // `ran` gives the results the bigger box.
  const { run, say } = news(m);
  return `${head(m)}${tip(m)}<div id="stack"${m.state.phase === "idle" ? "" : ' class="ran"'}><section class="box" id="top">${tabs(m)}</section><div class="sash" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Resize the task and the results" aria-valuemin="20" aria-valuemax="80" data-sash="split"></div><div class="run">${runRow(m)}</div>${m.help?.note ? `<p class="note why">${esc(m.help.note)}</p>` : ""}<section class="box" id="low" aria-label="Results"><div class="scroll" data-pane="results" data-run="${esc(run)}" data-say="${esc(say)}">${results(m)}</div></section></div>`;
}

export function emptyHtml(
  next: { title: string } | undefined,
  barShown: boolean,
  words = "Pick a lab on the left.",
): string {
  return `<div class="empty">${title("Ready for a lab?")}${
    next
      ? press(
          'data-type="continue"',
          "big next",
          `${svg("play", 22)}<span>Continue: ${esc(next.title)}</span>`,
        )
      : `<p>${esc(words)}</p>`
  }${barShown ? "" : press('data-type="labs"', "btn", `${svg("sidebar", 20)}<span>Show my labs</span>`)}</div>`;
}
