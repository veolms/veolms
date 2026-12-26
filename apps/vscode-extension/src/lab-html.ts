/**
 * The lab screen on the right: what goes inside `#app`. Pure: data in, HTML
 * text out. Every text is escaped, and nothing sets a style attribute.
 * `data-type` is a press for the extension; `data-tab` and `data-open` stay in
 * the page. `continue` opens `next`, the next unfinished lab; `prev` and `next`
 * open the neighbours.
 */

import { checkRows, type CheckRow } from "./check-rows.ts";
import { versionLine } from "./checklist.ts";
import { FLAVOUR } from "./flavour.ts";
import type { BarLab, labPlace } from "./labs-list.ts";
import { isWin } from "./next-item.ts";
import { escapeHtml as esc, svg } from "./panel-chrome.ts";
import type { RunState } from "./run-check.ts";
import { serverSays, type StripModel } from "./strip-html.ts";
import { taskHtml } from "./task-html.ts";

export type LabModel = Omit<StripModel, "task" | "next"> & {
  /** The statement as written (see taskHtml). */
  task: string;
  kind: "function" | "node";
  place?: ReturnType<typeof labPlace>;
  /** The left bar is on screen. */
  barShown: boolean;
  /** The next unfinished lab, only with a win. */
  next?: { courseId: string; lab: BarLab };
  /** Nothing left: every lab passed, or every one that runs in VS Code. */
  allDone?: "all" | "here";
};

type Finished = Extract<RunState, { phase: "finished" }>;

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

const bits = (passed: number, total: number) =>
  `<div class="bits" aria-hidden="true">${Array.from({ length: total }, (_, i) => (i < passed ? '<i class="y"></i>' : "<i></i>")).join("")}</div>`;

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

/** The task box: a tab for each pane, and the panes. */
function tabs(m: LabModel): string {
  const list: [string, string, string][] = [
    ["task", "Task", taskHtml(m.task)],
    ["help", "Help", ""],
    ["tries", "My tries", ""],
    ...(m.kind === "node"
      ? [["server", "Try it", ""] as [string, string, string]]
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
  return `<div class="card"><div class="name">${svg("fail", 26, "fail")}<span>${esc(r.name)}</span></div>${details(r, m.kind === "node")}${acts ? `<div class="acts">${acts}</div>` : ""}</div>`;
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
const passed = (m: LabModel): boolean =>
  m.state.phase === "finished" &&
  (isWin(m.state) ||
    (!!m.signedOut && m.state.status === "not-checked" && localPass(m.state)));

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

function finished(m: LabModel, s: Finished): string {
  const rows = checkRows(s);
  // Old server results keep their count but not their rows.
  const counted = rows.length
    ? { passed: rows.filter((r) => r.passed).length, total: rows.length }
    : (s.server ?? {
        passed: s.report.results.filter((r) => r.passed).length,
        total: s.report.results.length,
      });
  const list = (skip?: number) =>
    rows.length
      ? `<div class="checks">${rows.map((r, i) => (i === skip ? "" : checkLine(r, i, m, s))).join("")}</div>`
      : "";
  if (passed(m))
    return `<div class="col"><div class="won">${svg("pass", 46, "pass")}<div>${title("Lab passed")}<p class="sec">${esc(savedLine(m, s, counted.total))}</p></div></div>${bits(counted.total, counted.total)}${list()}${output}</div>`;
  const first = rows.findIndex((r) => !r.passed);
  const version =
    s.status === "different" &&
    versionLine(nameOf(m), s.localNode, s.server?.nodeVersion);
  return `<div class="col">${score(counted.passed, counted.total)}${said(m, s.status, localPass(s))}${version ? `<p class="note">${esc(version)}</p>` : ""}${first < 0 ? "" : card(rows[first]!, first, m, s)}${list(first)}${output}</div>`;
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
  return `${head(m)}${tip(m)}<div id="stack"${m.state.phase === "idle" ? "" : ' class="ran"'}><section class="box" id="top">${tabs(m)}</section><div class="sash" role="separator" tabindex="0" aria-orientation="horizontal" aria-label="Resize the task and the results" data-sash="split"></div><div class="run">${runRow(m)}</div><section class="box" id="low" aria-label="Results"><div class="scroll" data-pane="results">${results(m)}</div></section></div>`;
}

export function emptyHtml(
  next: { title: string } | undefined,
  barShown: boolean,
): string {
  return `<div class="empty">${title("Ready for a lab?")}${
    next
      ? press(
          'data-type="continue"',
          "big next",
          `${svg("play", 22)}<span>Continue: ${esc(next.title)}</span>`,
        )
      : "<p>Pick a lab on the left.</p>"
  }${barShown ? "" : press('data-type="labs"', "btn", `${svg("sidebar", 20)}<span>Show my labs</span>`)}</div>`;
}
