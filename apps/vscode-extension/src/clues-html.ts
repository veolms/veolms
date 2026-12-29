/** "Clues from your class", the last part of the Help tab. Pure: data in, HTML text out. */

import type { Clue, Clues, Said } from "./clues.ts";
import { acts, ago, escapeHtml as esc, press, svg } from "./panel-chrome.ts";

export type CluesModel = Clues & {
  /** Nobody is signed in: there is nothing to read as. */
  signedOut: boolean;
  /** What the course lets its learners post. */
  canClue: boolean;
  canAsk: boolean;
};

/** The longest question, clue or reply; the check and the code are added to it. */
export const ASK_LIMIT = 5_000;

const count = (n: number) => `${n} ${n === 1 ? "reply" : "replies"}`;

/** A name, when, the words, and the code under its cover. `kind` is what the learner sees it called. */
const saidPart = (s: Said, kind: "clue" | "question" | "reply") =>
  `<p class="by"><b>${esc(s.who)}</b>${s.badge ? `<span class="badge">${esc(s.badge)}</span>` : ""}<small>${kind === "reply" ? "" : kind === "clue" ? "Clue, " : "Question, "}${ago(s.at, Date.now())}</small></p>${s.text ? `<p class="sec pre">${esc(s.text)}</p>` : ""}${s.code ? `<button type="button" class="cover" data-open="code-${s.id}" aria-expanded="false">${svg("eye", 20)}<span class="shut">Show the code in this ${kind}</span><span class="shown">Hide the code</span></button><div class="out" hidden>${esc(s.code)}</div>` : ""}`;

const face = (who: string) =>
  `<span class="face" aria-hidden="true">${esc([...who][0]?.toUpperCase() ?? "")}</span>`;

/** The replies and the box for one more; read from the site once they are opened. */
function thread(c: Clue): string {
  if (!c.thread)
    return c.failed
      ? `<p class="sec">${esc(`Could not load the replies. ${c.failed}`)}</p>${acts(press(`data-type="replies" data-id="${c.id}"`, "btn", "Try again"))}`
      : `<p class="sec" data-wait="${c.id}">Loading the replies…</p>`;
  const list = c.thread
    .map(
      (r) =>
        `<div class="clue">${face(r.who)}<div>${saidPart(r, "reply")}</div></div>`,
    )
    .join("");
  if (c.locked)
    return `${list}<p class="sec">This one takes no more replies.</p>`;
  return `${list}<textarea class="i words" id="reply-${c.id}" rows="1" maxlength="${ASK_LIMIT}" aria-label="Your reply" placeholder="Write a reply"${c.sending ? " readonly" : ""}>${esc(c.draft)}</textarea>${acts(
    press(
      `data-type="reply" data-id="${c.id}"${c.sending ? " disabled" : ""}`,
      "btn",
      `${svg("send", 20)}<span>${c.sending ? "Sending…" : "Send reply"}</span>`,
    ),
  )}`;
}

const clue = (c: Clue) =>
  `<article class="clue">${face(c.who)}<div>${saidPart(c, c.kind)}<div class="foot">${press(
    `data-type="like" data-id="${c.id}" aria-pressed="${c.liked}"`,
    "soft",
    `${svg("thumb", 20)}<span>Helpful${c.likes > 0 ? ` ${c.likes}` : ""}</span>`,
  )}${press(
    `data-open="re-${c.id}" data-replies="${c.id}" aria-controls="re-${c.id}" aria-expanded="false"`,
    "soft",
    `${svg("chat", 20)}<span>${c.replies ? count(c.replies) : "Reply"}</span>`,
  )}</div>${c.error ? `<p class="err" role="alert">${esc(c.error)}</p>` : ""}<div class="replies" id="re-${c.id}" hidden>${thread(c)}</div></div></article>`;

/** What stands below the two buttons: nothing above it moves when the clues come in. */
function list(m: CluesModel): string {
  const line = (words: string, attrs = "") =>
    `<p class="sec"${attrs}>${esc(words)}</p>`;
  const items = m.list.length
    ? `<div>${m.list.map(clue).join("")}</div>`
    : m.state === "ready"
      ? line(
          m.canClue
            ? "No clues here yet. You can share the first one."
            : "Nothing here yet.",
        )
      : "";
  if (m.state === "failed")
    return `${items}${line(`Could not load the clues. ${m.why}`)}${acts(press('data-type="clues"', "btn", "Try again"))}`;
  if (m.state === "idle")
    return items + line("Loading the clues…", ' data-wait="clues"');
  // The button stays while the next ones come: the keyboard keeps its place.
  const more = (words: string, attrs = "") =>
    acts(press(`data-type="clues"${attrs}`, "btn", words));
  if (m.state === "loading")
    return items
      ? items + more("Loading…", " disabled")
      : line("Loading the clues…");
  return m.more ? items + more("Show more clues") : items;
}

export function cluesPart(m: CluesModel): string {
  const buttons =
    (m.canClue
      ? press(
          'data-type="clue"',
          "btn",
          `${svg("bulb", 22, "now")}<span>Share a clue</span>`,
        )
      : "") +
    (m.canAsk
      ? press(
          'data-type="ask"',
          "btn",
          `${svg("chat", 22, "talk")}<span>Ask a question</span>`,
        )
      : "");
  return `<section class="clues" data-told="${m.told ? esc(`${m.told.n} ${m.told.words}`) : ""}"><h2 class="t">Clues from your class</h2>${m.signedOut ? '<p class="sec">Sign in to read them and to share yours.</p>' : acts(buttons) + list(m)}</section>`;
}
