# VeoAI P6: Communication, Support and Team Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A staff person's own AI app can read their team chats, tasks, support queue, team and workshops without a learner's name or words, and can write there; everything a learner would see, and every role or invite change, waits for the person's click.

**Architecture:** The same two builders as before: `readsBehind(door)` for reads and `defineAction` for changes, both over our own `/v1` routes as the person. New is one text step: every answer of the `comms_*` and `team_*` doors passes `scrubbed`, which takes emails and phone numbers out of text and swaps `@username` of a learner for this person's code. A room guard (`staffRoom`) decides from the room itself whether its text may be read or written.

**Tech Stack:** Fastify, Kysely, Zod 4, node:test, MCP SDK.

**Spec:** `docs/superpowers/specs/2026-12-22-veoai-chat-first-mcp-design.md` (3.9, 3.11, 5, 6); `2026-12-24-veoai-design-check.md` wins where they differ.

## Global Constraints

- "Only counts, ids and the confusion summary go out" of what learners write: no course group message, learner private chat, ticket text, ticket title, report content, restriction reason or note.
- "Return staff and role names under clear labels such as `staffName`"; staff emails masked.
- "Ask for Confirm when a closed ticket, a meeting or a 'new quiz' notice would reach a learner, or prevent the notice."
- Role and invite changes ask again for proof (Adarsh's main chat, 25 Dec): `role_add`, `role_edit`, `role_delete`, `member_roles`, `member_remove`, `invite`, `invite_roles`, `invite_revoke`. Deletes that cannot be undone and money (cancel a paid workshop, remove a paid seat, a price) ask for proof too.
- A file uploaded in our app is never given to the AI; a message with files says how many.
- TA accounts are learners: a code, never a name.
- No screens. Picking learners for a meeting on the Confirm page and the "add registrant" form wait for the drawing: `meeting_invite_learners` is left out, `registrant_add` gives the address of our own page.

## Review Focus

- A room that becomes readable for the wrong reason: a private chat with someone who was staff and is a learner now, a team group with a helper account in it, the notices chat (sign-in codes).
- A reply, forwarded message or task that carries text from a course group into a staff room: `replyTo.preview` and `task.title` come from another room.
- Saving a text back after the scrub: "[email hidden]" must never overwrite what staff wrote.
- A summary for the chat that quotes staff text (a task's title) with a learner's email in it.
- An AI retry that posts a message twice.

---

### Task 1: The text step

**Files:** Create `tools/staff-text.ts`, test. Modify `tools/registry.ts`, `tools/learner-codes.ts`, `tools/learner-codes.repository.ts`, `tools/tools.ts`.

**Produces:** `scrubbed(value, learnersNamed: (usernames) => Promise<Map<username, code>>)`: every string in it with emails as `[email hidden]`, phone numbers as `[phone hidden]`, `@username` of a learner as `@L-K7QF2M`; ids, dates and staff usernames stay. Registry runs it for doors `comms_*` and `team_*`, after the code step, on answers, drafts and undo answers. Service `isScrubbed(text)`: `true` when the scrub would change it.

- [ ] Tests: each kind, two in one text, a uuid and a date stay, a staff `@name` stays, a cursor stays whole. FAIL, implement, PASS, commit.

### Task 2: `comms_read`

**Files:** Create `tools/comms-read.tools.ts`, `tools/staff-rooms.ts`. Modify `tools/tools.ts`, `mcp/doors.ts`.

**Produces:** `staffRoom(api, roomId): Promise<ChatRoomDetail>`: refuses (403 `LEARNER_ROOM`) every room that is not a team group or a private chat whose other person is staff, and the notices chat.

`chats`, `team_messages` (`{ roomId, before?, search? }`), `notifications` (type, time, course), `my_settings`, `support_inbox` (`{ kind, status?, category?, assignee?, cursor? }`, id, number, category, status, priority, assignee, times; no title, snippet or requester name), `support_stats`, `support_team`, `chat_reports`, `moderation_reports`, `chat_restrictions`.

- [ ] Flow `104-mcp-comms.flow.test.ts`: two learners with details that stand out write a course group message, a private chat, a ticket and a report; none of it is in any answer. A staff message that names them comes with email, phone and `@username` hidden. A course group and the notices chat are refused.

### Task 3: `comms_change`

**Files:** Create `actions/comms.actions.ts`, test.

At once: `post_team_message` (once-only key), `edit_my_message`, `react`, `pin`, `my_chat_state`, `my_settings`, `notifications_read`, `team_group_add`, `team_group_members`, `ticket_note`, `ticket_note_pin`, `report_handled`, `support_routing`.
Waits when a learner is told: `ticket_update` (`mode: "live"`, live when the ticket is resolved or reopened).
Confirm: `post_course_announcement`, `edit_course_announcement`, `ticket_reply`, `turn_on_course_chat`, `group_settings`. With proof: `delete_message`, `ticket_delete_message`.

- [ ] Tests: a note is never seen by the learner; the learner gets the reply only after the click and exactly the text on the page; an announcement needs the click; an answered ticket that got a new learner message meanwhile is refused at the click; the same message twice posts once.

### Task 4: `team_read`

**Files:** Create `tools/team-read.tools.ts`.

`tasks`, `open_task` (description and title removed when the source room is not a staff room), `task_stats`, `task_people`, `roles`, `members`, `invitations`, `workshops`, `open_workshop` (join links and passcodes left out), `publish_check`, `workshop_sections`, `registrants`, `meeting`, `live_status`.

- [ ] Flow `105-mcp-team.flow.test.ts`: the sweep of Task 2 over these; a task made in our app from a course group message shows neither title nor description; members' emails are masked.

### Task 5: `team_change`

**Files:** Create `actions/team.actions.ts`, `actions/workshops.actions.ts`, test.

At once: `task_add`, `task_edit`, `task_forward`, `task_comment`, `task_comment_edit`, `task_from_message` (staff rooms only), `member_title`, `workshop_add`, `workshop_edit` (`live`: waits when published), `meeting_add` and `meeting_invite_staff` (staff ids only), `registrant_add` (address of our page).
Confirm: `invite_resend`, `workshop_publish`, `workshop_unpublish`, `workshop_email`, `workshop_recording`, `meeting_edit`, `live_start`, `live_end`.
With proof: `task_delete`, `task_comment_delete`, `role_add`, `role_edit`, `role_delete`, `member_roles`, `member_remove`, `invite`, `invite_roles`, `invite_revoke`, `workshop_price`, `workshop_cancel`, `workshop_delete`, `registrant_remove`.

- [ ] Tests: every role and invite change is refused without a code; a role page lists each permission added and taken away; an instructor is refused members; a learner's id in `meeting_invite_staff` is refused; a cancelled paid workshop's page says how many are refunded.

### Task 6: End of the stage

- [ ] Output field check for all new jobs; a sweep in both flows that runs every read as admin.
- [ ] Unit tests, all flows, both typechecks, eslint. Fresh review of `feat/veoai-p5..feat/veoai-p6`; fix; report to `ailayers`.
