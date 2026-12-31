/**
 * The lab screen on the right: what goes inside `#app`. Pure: data in, HTML
 * text out. Every text is escaped, and nothing sets a style attribute.
 * `data-type` is a press for the extension; `data-tab` and `data-open` stay in
 * the page. `continue` opens `next`, the next unfinished lab; `prev` and `next`
 * open the neighbours.
 */

import { STATUS_CODES } from "node:http";

import type { Attempt, AttemptStatus } from "./attempts.ts";
import {
  checkRow,
  checkRows,
  resultsShown,
  type CheckRow,
} from "./check-rows.ts";
import { verdictLines, versionLine } from "./checklist.ts";
import { ASK_LIMIT, cluesPart, type CluesModel } from "./clues-html.ts";
import { FLAVOUR } from "./flavour.ts";
import type { AnswerState, HintRow } from "./lab-help.ts";
import type { BarLab, labPlace } from "./labs-list.ts";
import { isWin } from "./next-item.ts";
import { acts, ago, escapeHtml as esc, press, svg } from "./panel-chrome.ts";
import { changedLines } from "./pretty.ts";
import type { RunState } from "./run-check.ts";
import { taskHtml } from "./task-html.ts";
import type { TryKind } from "./try-example.ts";
import type { TryResult } from "./try-run.ts";

export type LabModel = {
  title: string;
  /** The statement as written (see taskHtml). */
  task: string;
  /** The lab's checks are not on this computer: on their way, or they could not come. */
  noSuite?: "loading" | "failed";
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
  /** At most one tip, below the results: coming and going, it moves nothing. */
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
  /** What the class wrote about the lab. Left out where the site has none of it, or the course allows none. */
  clues?: CluesModel;
  /** The page a question or a clue is written on once opened; `canAsk` is the one button of a site without clues. */
  ask?: {
    canAsk: boolean;
    kind?: "clue" | "question";
    open: boolean;
    text: string;
    /** The failing check it is about, and the files that go along while `code` is on. */
    row?: CheckRow;
    files?: string[];
    code?: boolean;
    busy?: boolean;
    error?: string;
    /** With `assignmentId` it is among the problem's own posts. */
    posted?: { threadId: string; assignmentId?: string };
  };
  /** "Try it": what the learner typed and what came back. The server's fields are for a lab that is one. */
  request?: {
    lab: TryKind;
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
    /** The code or the command to try, and what a try without a web server gave. */
    text?: string;
    result?: TryResult;
    busy?: boolean;
  };
  /** The editor shows the learner's code beside the answer or an old try, side by side or in one view. */
  compare?: { with: "answer" | "try"; sides: boolean };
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
    label: `Try ${a.n}: ${passed} of ${total} passed`,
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

/** A button with no word on it: its name is for screen readers and the tooltip. */
const iconButton = (attrs: string, name: string, icon: string) =>
  `<button type="button" ${attrs} class="btn icon" aria-label="${name}" title="${name}">${icon}</button>`;

const nameOf = (m: LabModel) => m.displayName ?? FLAVOUR.displayName;

const checksWord = (n: number) => (n === 1 ? "check" : "checks");

const title = (words: string) => `<h2 class="t">${words}</h2>`;

const score = (passed: number, total: number) =>
  title(`${passed} of ${total} ${checksWord(total)} passed`);

/** What the learner's program printed, in its own words; nothing when it printed nothing. */
const PRINTED = "What your code printed";
const printedBox = (text: string) =>
  `<div class="out printed">${esc(text)}</div>`;
const printedLine = (text?: string) =>
  text
    ? `<div><button type="button" class="chk fold" data-open="printed" aria-expanded="false"><span>${PRINTED}</span>${svg("right", 14, "caret")}</button><div hidden>${printedBox(text)}</div></div>`
    : "";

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

/** What the editor shows beside the code: the way back, the other way to see it, and which side is which. */
const besideCode = (c: NonNullable<LabModel["compare"]>, first = "") => {
  const answer = c.with === "answer";
  const where = c.sides
    ? answer
      ? "Your code is on the left. The answer is on the right."
      : "Your old try is on the left. Your code now is on the right."
    : answer
      ? "Red lines are yours. Green lines are the answer's."
      : "Red lines are from your old try. Green lines are your code now.";
  return `${acts(first + press('data-type="back"', first ? "btn" : "btn white", `${svg("left", 18)}<span>Back to my code</span>`) + press('data-type="sides"', "btn", c.sides ? "Show in one view" : "Show side by side"))}<p class="sec">${where}</p>`;
};

/** The answer, as its state has it today. After a pass only what can be pressed is shown. */
function answerRow(m: LabModel): string {
  const a = m.help?.answer;
  const won = passed(m);
  // The same place and size as the button it takes over from: nothing moves.
  if (m.compare?.with === "answer")
    return `<div class="card swap">${besideCode(m.compare)}</div>`;
  if (a?.state === "ready")
    return `<div class="card swap">${acts(
      press(
        'data-type="answer"',
        "btn",
        `${svg("eye", 22, "lab-tone")}<span>${won ? "Compare with the answer" : "See the answer beside your code"}</span>`,
      ),
    )}<p class="sec">It opens beside your code. Your code stays as it is.</p></div>`;
  if (won) return "";
  if (a?.state === "offline")
    return lockedRow("See the answer (needs the internet)");
  return a?.state === "locked" ? lockedRow(a.reason.replace(/\.$/, "")) : "";
}

/** "Ask the class" on the Help tab, for a site that has no clues. */
const askButton = (a: LabModel["ask"]) =>
  a?.canAsk
    ? acts(
        press(
          'data-type="ask"',
          "btn",
          `${svg("chat", 22, "talk")}<span>Ask the class about this</span>`,
        ),
      )
    : "";

/** What the learner writes to the class: one box, and what goes along with it. */
function askPage(m: LabModel, a: NonNullable<LabModel["ask"]>): string {
  const clue = a.kind === "clue";
  const name = esc(nameOf(m));
  const back = press(
    'data-type="askClose"',
    "btn",
    `${svg("left", 18)}<span>Back to the lab</span>`,
  );
  const page = (inner: string) =>
    `<div class="scroll" id="askPage" data-from="${clue ? "clue" : "ask"}"><div class="col">${acts(back)}${inner}</div></div>`;
  if (a.posted)
    return page(
      `<div class="won">${svg("pass", 34, "pass")}${title("Your question is posted")}</div><p class="sec">Answers come on this ${a.posted.assignmentId ? "problem" : "lesson"}'s discussion on ${name}.</p><div class="card"><p class="pre">${esc(a.text)}</p></div>${acts(press('data-type="askOpen"', "btn white", "See it on the website"))}`,
    );
  // The website shows code as it is.
  const files = `${(a.files ?? []).join(", ")}${m.clues ? ". In VS Code it stays covered until someone opens it." : ""}`;
  const code = a.files?.length
    ? `<label class="tick"><input type="checkbox" id="askCode"${a.code ? " checked" : ""}${a.busy ? " disabled" : ""}><span><b>Add my code</b><small>${esc(files)}</small></span></label>`
    : "";
  const [heading, about, label, example, send] = clue
    ? [
        "Share a clue",
        `Say what helped you. Leave the last step for them to find. Your clue also shows in this lesson's discussion on ${name}.`,
        "What helped you?",
        "For example: I printed the value first, to see what I really had.",
        "Share it",
      ]
    : [
        m.clues ? "Ask a question" : "Ask the class",
        "Everyone in this course can read your question and answer it.",
        "What do you want to ask?",
        "For example: I think my code is right, but this check still fails. What am I missing?",
        "Post to the class",
      ];
  return page(
    `<div class="won">${clue ? svg("bulb", 34, "now") : svg("chat", 34, "talk")}${title(heading)}</div><p class="sec">${about}</p><label class="f" for="askText">${label}</label><textarea class="i words" id="askText" maxlength="${ASK_LIMIT}" placeholder="${example}"${a.busy ? " readonly" : ""}>${esc(a.text)}</textarea>${a.error ? `<p class="err" role="alert">${esc(a.error)}</p>` : ""}${a.row ? "" : code}${acts(
      press(
        `data-type="askSend"${a.busy ? " disabled" : ""}`,
        "btn white",
        `${svg("send", 20)}<span>${a.busy ? "Posting…" : send}</span>`,
      ),
    )}${a.row ? `<h3>Added below your question</h3><div class="card"><div class="name">${svg("fail", 26, "fail")}<span>${esc(a.row.name)}</span></div>${details(a.row, m.kind === "node")}${code}</div>` : ""}`,
  );
}

function helpPane(m: LabModel): string {
  const hints = m.help?.hints ?? [];
  const list = hints
    .map((h) =>
      h.body === undefined
        ? lockedRow(h.waiting ? `Hint ${h.n} (not loaded yet)` : lockedHint(h))
        : `<div class="card hint-card">${svg("signpost", 26, "hint")}<div><b>Hint ${h.n}</b><p class="sec pre">${esc(plainTask(h.body, Infinity))}</p></div></div>`,
    )
    .join("");
  // Said only where nothing else is on the tab. Without `help` the lab's checks are not read yet.
  const none = m.help && !m.clues ? "<p>This lab has no hints.</p>" : "";
  return `<div class="col">${hints.length ? title("Stuck? Start with a hint") + list : none}${answerRow(m)}${m.clues ? cluesPart(m.clues) : askButton(m.ask)}</div>`;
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
  const again = open
    ? press(
        `data-type="restore" data-n="${a.n}"`,
        "btn white",
        "Use this code again",
      )
    : "";
  const ways =
    open && m.compare?.with === "try"
      ? besideCode(m.compare, again)
      : acts(
          again +
            press(
              `data-type="compare" data-n="${a.n}"`,
              "btn",
              "Compare with my code",
            ),
        );
  return `<div><button type="button" class="chk try" data-open="try-${a.n}" aria-expanded="${open}">${svg(mark, 24, mark)}<span><b>Try ${a.n}</b><small>${esc(words)}</small></span>${copy ? "" : `<em>${passed} of ${total} passed</em>`}${svg("right", 14, "caret")}</button><div class="more"${open ? "" : " hidden"}>${checks}${ways}</div></div>`;
}

const triesPane = (m: LabModel) =>
  `<div class="col">${title("My tries")}${
    // Still open from before a reload: no row is known to be the one.
    m.compare?.with === "try" && !m.attempts.some((a) => a.n === m.viewing)
      ? `<div class="card">${besideCode(m.compare)}</div>`
      : ""
  }${
    m.attempts.length
      ? `<div class="checks">${m.attempts.map((a) => tryRow(m, a)).join("")}</div>`
      : '<p class="sec">No tries yet. Press Run, and each try is kept here.</p>'
  }</div>`;

/** The reply box shows at most this many characters of what the learner's server said. */
const REPLY_SHOWN = 2000;

/** A reply under its status; a refusal or a failure is a plain line, with what the program said below it. */
function replyPart(lines: string[]): string {
  const [first = "", ...rest] = lines;
  const text = rest.join("\n");
  const [, code, name = "", ms = ""] =
    /^(\d{3}) ?(.*?)(?: · (\d+ ms))?$/.exec(first) ?? [];
  if (!code)
    return first
      ? `<div class="card" id="result"><div class="name">${svg("fail", 26, "fail")}<span>${esc(first)}</span></div>${text ? `<div class="out" id="reply">${esc(text)}</div>` : ""}</div>`
      : "";
  const shown =
    text.length > REPLY_SHOWN
      ? `${text.slice(0, REPLY_SHOWN)}\n(Showing the first ${REPLY_SHOWN} characters.)`
      : text;
  return `<div class="card" id="result"><h3>Your server replied</h3><p class="status"><b class="${Number(code) < 400 ? "pass" : "now"}">${esc(`${code} ${name}`)}</b><span>${ms}</span></p><div class="out" id="reply">${valueLines(shown || "(an empty reply)")}</div></div>`;
}

/** What a try gave, in a lab with no web server. */
function resultPart(r: TryResult | undefined): string {
  if (!r) return "";
  const { value = "" } = r;
  const shown =
    value.length > REPLY_SHOWN
      ? `${value.slice(0, REPLY_SHOWN)}\n(Showing the first ${REPLY_SHOWN} characters.)`
      : value;
  const status =
    r.status === undefined
      ? ""
      : `<p class="status"><b class="${r.status < 400 ? "pass" : "now"}">${esc(`${r.status} ${STATUS_CODES[r.status] ?? ""}`.trim())}</b></p>`;
  const words = r.ok
    ? `<h3>${esc(r.words)}</h3>`
    : `<div class="name">${svg("fail", 26, "fail")}<span>${esc(r.words)}</span></div>`;
  return `<div class="card" id="result">${words}${status}${value ? `<div class="out" id="reply">${valueLines(shown)}</div>` : ""}${r.note ? `<p>${esc(r.note)}</p>` : ""}${r.printed ? `<div><h3>${PRINTED}</h3>${printedBox(r.printed)}</div>` : ""}</div>`;
}

/** The kind of request, the address and, where one is sent, the body. */
function requestBoxes(
  r: NonNullable<LabModel["request"]>,
  address: string,
  body: boolean,
): string {
  const method = (name: string, does: string) =>
    `<button type="button" class="way" data-method="${name}" aria-pressed="${r.method === name}"><b>${name}</b><small>${does}</small></button>`;
  return `<div class="ways" role="group" aria-label="Kind of request">${method("GET", "Ask for something")}${method("POST", "Send something")}</div><label class="f">${address}<input class="i" id="path" value="${esc(r.path)}" spellcheck="false" placeholder="/"></label>${body ? `<label class="f"${r.method === "POST" ? "" : " hidden"}>What to send with it<textarea class="i" id="body" rows="4" spellcheck="false" placeholder="{ &quot;name&quot;: &quot;Asha&quot; }">${esc(r.body)}</textarea></label>` : ""}`;
}

const NO_TRY = "This is only for you: it does not count as a try.";

/** The learner's own code with their own values: a request, a call or a command, as the lab needs. */
function tryPane(r: NonNullable<LabModel["request"]>): string {
  const { lab, text = "" } = r;
  const go = (icon: "send" | "play", words: string) =>
    acts(
      press(
        `id="send"${r.busy ? " disabled" : ""}`,
        "btn white",
        `${svg(icon, 20)}<span>${r.busy ? "Running…" : words}</span>`,
      ),
    );
  // Tall enough for the example, without pushing the button off the screen.
  const rows = Math.min(10, Math.max(3, text.split("\n").length));
  const boxes =
    lab.kind === "request"
      ? `${title("Send a request")}<p class="sec">Send your function any request and see what it returns. ${NO_TRY}</p>${requestBoxes(r, "Address", lab.body)}${go("send", "Send")}`
      : lab.kind === "program"
        ? `${title("Try your program")}<p class="sec">Type the command as you would in a terminal, and see what your program prints.${/^\w+=/.test(lab.example) ? " Settings go in front, as in the example. That works here on every computer." : ""} ${NO_TRY}</p><label class="f">Command<input class="i" id="code" value="${esc(text)}" spellcheck="false"></label>${go("play", "Try it")}`
        : `${title("Try your code")}<p class="sec">Change the values to your own and see what your code returns. ${NO_TRY}</p><label class="f">Code to run<textarea class="i" id="code" rows="${rows}" spellcheck="false">${esc(text)}</textarea></label>${go("play", "Try it")}`;
  const { result } = r;
  const said = result
    ? `${result.words}${result.ok ? ` ${(result.value ?? "").slice(0, 200)}` : ""}`
    : "";
  return `<div class="col" data-reply="${esc(said)}">${boxes}${resultPart(result)}</div>`;
}

/** The learner's own web server: Send starts it by itself, so there is no Start button. */
function serverPane(r: NonNullable<LabModel["request"]>): string {
  // It runs, but not where we can reach it: that is what came of Send.
  const reply =
    r.running && r.note && !r.busy && !r.reply?.length
      ? [r.note]
      : (r.reply ?? []);
  const [first = ""] = reply;
  const said = /^\d{3} /.test(first)
    ? `Your server replied ${first.split(" · ")[0]}`
    : first;
  return `<div class="col" data-reply="${esc(said)}">${title("Send a request")}<p class="sec">Ask your server for something, like a browser does, and see what it sends back. ${NO_TRY}</p>${requestBoxes(r, "Address on your server", true)}${acts(
    press(
      `id="send"${r.busy ? " disabled" : ""}`,
      "btn white",
      `${svg("send", 20)}<span>${r.busy ? "Waiting for your server…" : "Send"}</span>`,
    ) +
      (r.running ? press('data-type="serverStop"', "btn", "Stop server") : ""),
  )}${r.note && reply[0] !== r.note ? `<p class="note">${esc(r.note)}</p>` : ""}${replyPart(reply)}</div>`;
}

const NO_TASK = {
  loading: "Loading the task…",
  failed:
    "Could not load the task. Check your connection, then open the lab again.",
};

/** The task box: a tab for each pane, and the panes. */
function tabs(m: LabModel): string {
  const r = m.request;
  // The tab with the way back is marked while the editor shows more than the learner's code.
  const marked = m.compare && (m.compare.with === "answer" ? "help" : "tries");
  const list: [string, string, string][] = [
    [
      "task",
      "Task",
      m.noSuite
        ? `<div class="col task"><p>${NO_TASK[m.noSuite]}</p></div>`
        : taskHtml(m.task),
    ],
    ["help", "Help", helpPane(m)],
    ["tries", "My tries", triesPane(m)],
  ];
  if (r)
    list.push(
      r.lab.kind === "server"
        ? ["server", "Send request", serverPane(r)]
        : [
            "server",
            r.lab.kind === "request" ? "Send request" : "Try it",
            tryPane(r),
          ],
    );
  return `<div class="tabs">${list.map(([tab, words]) => `<button type="button" data-tab="${tab}" aria-pressed="${tab === "task"}"${tab === marked ? ` class="marked" title="${m.compare!.with === "answer" ? "The answer is open beside your code" : "An old try is open beside your code"}"` : ""}>${words}</button>`).join("")}</div>${list.map(([tab, , pane]) => `<div class="scroll" data-pane="${tab}"${tab === "task" ? "" : " hidden"}>${pane}</div>`).join("")}`;
}

/** The checks in two columns: the same place and size before, during and after a run. */
const checkList = (rows: string[], busy = false) =>
  rows.length
    ? `<div class="checks two${busy ? " busy" : ""}">${rows.join("")}</div>`
    : "";

const waiting = (names: string[], busy = false, icon: "dot" | "pass" = "dot") =>
  checkList(
    names.map(
      (n) =>
        `<div class="chk wait">${svg(icon, 24, icon)}<span>${esc(n)}</span></div>`,
    ),
    busy,
  );

const lineButton = (r: CheckRow, i: number, entry: string) =>
  r.at
    ? press(
        `data-type="jump" data-n="${i}"`,
        "btn",
        `${svg("crosshair", 20)}<span>Show line ${r.at.line}${r.at.file === entry ? "" : ` of ${esc(r.at.file)}`}</span>`,
      )
    : "";

/** A laid-out value, a line each: names in their own colour, and a mark on the lines the other value does not have. */
const valueLines = (value: string, other = value) =>
  changedLines(value, other)
    .map(({ text, changed }) => {
      const [, indent = "", name, rest = ""] =
        /^(\s*)("(?:[^"\\]|\\.)*")(: [^]*)$/.exec(text) ?? [];
      const words = name
        ? `${indent}<span class="key">${esc(name)}</span>${esc(rest)}`
        : esc(text);
      return `<div class="ln${changed ? " x" : ""}">${words}</div>`;
    })
    .join("");

/** What was wanted, given and called; else the check's own message. */
function details(r: CheckRow, node: boolean): string {
  // A script check looks at one value of many: "return" and "reply" would often be wrong.
  const [want, gave] =
    node || r.word
      ? [r.word ?? "Should be", "You got"]
      : ["Should return", "You returned"];
  // A pass needs no "nothing": only a value that was wanted can be missing.
  const got = r.got ?? (r.want === undefined ? undefined : "nothing");
  // Given what was wanted, one of the two says it all.
  const both = r.want !== undefined && r.want !== got;
  const pairs = [
    [want, r.want, "want", got],
    [gave, r.want === got ? undefined : got, "got", r.want],
    [node ? "We sent" : "We called", r.sent, "", r.sent],
  ].filter(([, value]) => value !== undefined);
  const tall = pairs.some(([, value]) => value!.includes("\n"));
  const table = pairs.length
    ? `<dl class="vals${tall ? ` tall${both ? " two" : ""}` : ""}">${pairs.map(([word, value, tone, other]) => `<div${tone ? ` class="${tone}"` : ""}><dt>${word}</dt><dd>${valueLines(value!, other)}</dd></div>`).join("")}</dl>`
    : "";
  // With an expected value the reason only says it again.
  return (
    table + (r.want === undefined && r.reason ? `<p>${esc(r.reason)}</p>` : "")
  );
}

/** One check in the list: a press shows what it wanted and got, below the list. */
function checkLine(r: CheckRow, i: number, on: boolean): string {
  const mark = r.passed ? "pass" : "fail";
  return `<button type="button" class="chk" data-pick="${i}" aria-pressed="${on}">${svg(mark, 24, mark)}<span><span class="sr">${r.passed ? "Passed" : "Failed"}: </span>${esc(r.name)}</span></button>`;
}

/** One check's values and its line: only the picked one is on screen. */
const look = (r: CheckRow, i: number, m: LabModel, s: Finished, on: boolean) =>
  `<div class="look" data-look="${i}"${on ? "" : " hidden"}>${details(r, m.kind === "node") || (r.passed ? '<p class="sec">This check passed.</p>' : "")}${lineButton(r, i, s.entry)}</div>`;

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

/** Every check passed here and the site has not answered yet: not a pass until it has. */
export const beingChecked = (state: RunState): boolean =>
  state.phase === "finished" && state.status === "checking" && localPass(state);

/** Passed here, and nothing says otherwise: offline or signed out, nothing will for now. */
export const passedHere = (state: RunState, signedOut?: boolean): boolean =>
  state.phase === "finished" &&
  state.status !== "checking" &&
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
  const won = passed(m);
  const first = rows.findIndex((r) => !r.passed);
  const list = checkList(rows.map((r, i) => checkLine(r, i, i === first)));
  const looks = rows.map((r, i) => look(r, i, m, s, i === first)).join("");
  const col = (heading: string, note: string, last = "") =>
    `<div class="col">${heading}${list}${note}${looks}${printedLine(s.printed)}${last}</div>`;
  // The same shape before and after the site's answer: nothing moves.
  if (won || beingChecked(s))
    return col(
      won ? title("Lab passed") : score(count.total, count.total),
      `<p class="sec">${esc(savedLine(m, s, count.total))}</p>`,
    );
  const words = said(m, s.status, localPass(s));
  const heading = score(count.passed, count.total);
  // Words that go away again are last, so nothing moves up when they do.
  if (s.status !== "different") return col(heading, "", words);
  const version = versionLine(nameOf(m), s.localNode, s.server?.nodeVersion);
  return col(
    heading,
    `${words}${version ? `<p class="note">${esc(version)}</p>` : ""}`,
  );
}

function results(m: LabModel): string {
  const { state } = m;
  if (state.phase === "finished") return finished(m, state);
  if (state.phase === "running")
    return `<div class="col">${title("Checking your code…")}${waiting(m.checks, true)}</div>`;
  if (state.phase === "stopped")
    return `<div class="col"><p>${esc(state.message)}</p>${state.link ? press('data-type="link"', "link", esc(state.link.label)) : ""}</div>`;
  // A restored ("local") attempt is a copy, never a run.
  const newest = m.attempts.find((a) => a.status !== "local");
  if (newest) {
    // After a reload only the counts are left: they must not read as a confirmed pass,
    // and only a full count says how each check went.
    const { passed, total } = newest.server ?? newest;
    return `<div class="col">${score(passed, total)}${waiting(m.checks, false, total === m.checks.length && passed === total ? "pass" : "dot")}${said(m, newest.status, newest.total > 0 && newest.passed === newest.total)}${passed < total ? `<p class="note">This is from last time. Press Run to check your code again.</p>` : ""}</div>`;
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
  // Passed here, the site's word to come: no Hint to offer.
  if (beingChecked(m.state)) return run("Run again");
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
  if (m.ask?.open) return `${head(m)}${askPage(m, m.ask)}`;
  const { run, say } = news(m);
  return `${head(m)}<div id="stack"><section class="box" id="top">${tabs(m)}</section><div class="sash" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Resize the task and the results" aria-valuemin="20" aria-valuemax="80" data-sash="split"></div><div class="run">${runRow(m)}</div>${m.help?.note ? `<p class="note why">${esc(m.help.note)}</p>` : ""}<section class="box" id="low" aria-label="Results"><div class="scroll" data-pane="results" data-run="${esc(run)}" data-say="${esc(say)}">${results(m)}${tip(m)}</div></section></div>`;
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
