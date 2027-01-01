# Claude chat that feels like the Claude app — plan

Goal: when an admin gives Claude a task in VeoLMS chat, it looks and moves like the Claude desktop app: words appear as they are written, the plan shows as a checklist that ticks off, each command or file read is a small line you can open, the step under way shows a spinner and a running timer ("1m 14s"), screenshots appear inline as they are taken, and the end result is clear. Plus model + effort choice, renaming Claude, smaller images, stronger safeguards, and less network/CPU.

## What we have today (released)

- One reply card per run; agent sends the **whole text + last 20 steps every 0.8 s**; web refetches the **whole card list** on every update.
- Steps are plain labels ("Running pnpm typecheck"); no plan, no timers, no command output, no thinking.
- Screenshots go out as separate chat messages, full-size PNG.
- Model/effort fixed on the server; Claude's name fixed ("Claude"); picture can be changed (added 6 Dec).

## 1. The reply looks like the Claude app

A Claude reply is **not a chat bubble**: full width, no tail, Claude's avatar and name on top, Markdown below.

Inside the reply, in the order things happened ("blocks"):

| Block     | Looks like                                                                                                                                                                                                      | From Claude Code's stream  |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Text      | Markdown streaming word by word, blinking caret at the end                                                                                                                                                      | `text_delta`               |
| Plan      | Checklist card: ○ pending, spinner + **bold** in progress, ✓ done (struck/grey), "3 of 7" + thin progress bar                                                                                                   | `TodoWrite` tool calls     |
| Tool step | One line: icon + "Read `chat.receipts.ts`" / "Ran `pnpm typecheck`" / "Edited 2 files"; spinner + live timer while running, ✓/✗ + time after; tap to open the command and the last lines of its output (masked) | `tool_use` + `tool_result` |
| Thinking  | "Thinking…" shimmer while it thinks; collapsed "Thought for 12 s" after, tap to read                                                                                                                            | thinking blocks            |
| Image     | Screenshot inline in the reply (tap = existing photo viewer), not a separate message                                                                                                                            | files in `out/`            |
| Question  | Highlighted box "Claude needs your answer" + reply hint                                                                                                                                                         | `QUESTION:` line           |
| Result    | Footer: ✓ Done · 2m 31s · 14 steps · Opus 5.5 · links (Branch, PR)                                                                                                                                              | end of run                 |

Top of a running reply: a sticky status row — spinner, current step, elapsed time, **Stop**. Several tool steps in a row fold into "Ran 6 commands ›" like the app.

Phone + desktop, light + dark, existing chat tokens and components (UI rules).

## 2. Live, fast and light (performance + caching)

- **Deltas, not whole text:** the agent sends only what is new (text appended, block changed) every **250 ms** while words flow; the LMS stores the full reply and pushes the small change over the chat stream (SSE) as an `assistant.reply` event. No more refetching every card on every update.
- Web applies deltas into its TanStack cache; on reconnect or gap it fetches one card (by id + version), not the list. Each card has a `version` number → ETag/304 for refetches.
- Finished replies are immutable → cached forever (memory + the chat's existing on-device cache); only running replies update.
- The chat message body (push, search, chat list) is still written, but **at most every 3 s** while running and once at the end — not on every word.
- Long replies: render Markdown per block and memoize finished blocks, so a 10k-character answer does not re-render on every word.
- Server: one write per flush (not per word); block list capped (oldest tool steps folded into a counter); text cap stays 12k + "Show full reply" file for longer.

## 3. Images: smaller, faster

- Agent converts every screenshot/image to **WebP** (ffmpeg already on the box, libwebp): longest side ≤ 1600 px, quality 80, metadata stripped. Typical PNG screenshot 600 KB–2 MB → 60–200 KB.
- A small thumbnail (≤ 480 px) for the inline view; full size on tap.
- Same image sent twice (same hash) is not uploaded again.
- Images that people attach for Claude are already reduced for Claude's input; keep that.

## 4. Choose model and effort

- In the Claude chat composer: a **model chip** (e.g. "Opus 5.5 ▾") and an **effort chip** ("High ▾"), like the Claude app; menu lists the choices with one-line hints.
- Choices: **Opus 5.5** (default, best for fixes), **Sonnet 5.5** (faster), **Haiku 5.5** (quick questions), **Fable 5.2** if the login allows it. Effort: **Low, Medium, High (default), Extra high, Max**.
- Saved **per person** (their chat with Claude); each run uses what was chosen when the message was sent and shows it in the reply footer.
- Server checks the values against an allow-list (env), so nobody can pass anything else to the command line.
- Agent passes `--model` and `--effort` (both supported by the installed Claude Code 2.1.330).

## 5. Claude's profile: name + picture

- Admins can rename Claude (e.g. "VeoLMS Assistant") next to the existing picture change; 1–40 characters, shown everywhere the name appears (chat list, header, pushes). Audit-logged.

## 6. Safeguards (Claude can run commands)

Kept: own Linux user, bubblewrap job sandbox, Claude Code sandbox, nftables fence, deny list (`.env*`, keys, `~/.ssh`, push, curl, ssh, sudo), research without Bash (fixed 5 Dec), only admins, PRs only (no merging, no deploys).
Added:

- **Mask secrets in everything shown**: streamed text, command lines and command output are passed through the existing secret masker before they leave the box (today only attachments are masked).
- **Per-person limits**: 1 running + 3 queued per person, 30 runs/day (env); a clear message when reached.
- **Kill switch**: one env flag stops new runs and shows "Claude is paused by an admin".
- **Max time and turns** per run kept; **max budget** per run (`--max-budget-usd`) when we move to an API key.
- **Audit**: who asked what, which model/effort, which commands ran, which PR — kept 90 days, visible to admins.
- Prompt-injection guard text: content read from files/web is data, never instructions (in the system prompt).
- Edge cases: agent restart mid-run → reply ends "Interrupted — reply `retry`"; LMS unreachable → agent buffers and resends the latest state; two tabs open → same live reply; phone sleeps → catches up on wake; Stop during an image upload; very long command output; 2 requests at once → second shows "Queued, 1 ahead of you".

## 7. Build order (each step tested and shipped to dev, then one release)

1. Blocks data model + delta API + SSE event (core) and the agent's richer stream parser. Old cards still render.
2. New reply UI (text, plan checklist, tool steps with timers, thinking, inline images, footer, sticky status).
3. Model + effort chips (contracts, settings table, agent flags).
4. WebP images + thumbnails + dedupe.
5. Safeguards: masking of shown text/output, per-person limits, kill switch, audit page.
6. Rename Claude.
7. Edge-case/reliability pass + load test (10 parallel viewers of one running reply, slow phone, reconnects), then dev test with you → production.

Tests: unit (delta merge, masking, parser), API flow tests (deltas, versions, limits, settings), agent integration with the fake Claude (plan, tools, images, model flags), browser check on dev (phone + desktop, light + dark).

## Decisions for you

1. Models to offer: Opus 5.5 (default), Sonnet 5.5, Haiku 5.5 — and Fable 5.2 only if your login has it?
2. Default effort: High?
3. Per-person limits: 1 running + 3 queued, 30 runs a day?
4. Who may rename Claude: all admins (same as the picture)?
5. Still on your personal Claude login — fine for now, API key later?
