# VeoAI P3 Confirm and Course Building Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a connected AI app a staff person builds a course: drafts change at once, anything learners would see becomes a request that runs only after the person confirms it in the browser, and a delete can be undone for 10 minutes.

**Architecture:** Every change is one entry in a table of actions: what it looks like now, which of our own `/v1` routes it calls, and whether it asks first. The server calls those routes inside its own process as the person (`app.inject`), so the AI path gets the same permission checks, validation, cache clearing, page rebuilds and notices as the web buttons, because it is the same code. A request keeps only the AI's input and a fingerprint of what it saw; the confirm API looks again, refuses when anything differs, and then runs the same entry.

**Tech Stack:** Fastify (`inject`), `node:async_hooks`, Kysely/Postgres, Zod 4, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-22-veoai-chat-first-mcp-design.md` (3.4, 5, 6, 8) with `docs/superpowers/specs/2026-12-24-veoai-design-check.md`, which wins where they differ.

## Rulings made while planning

1. **Actions call our own routes, not the services.** The design says "toolbox jobs call services"; the check found that permission checks, page rebuilds and ticket notices sit on the routes. Calling the route fixes all of these at once. Cost if wrong: one file (`act-as.ts`) changes, the tables stay.
2. **A batch is not all-or-nothing.** The services open their own transactions. A batch runs in order, stops at the first failure and says how many were done. Only deletes and publishing of sections, lessons and resources take a list (at most 20).
3. **`edit_course` always goes through `/basics`**, which takes every field in the design's list. `/details` is not used.
4. **The Veo Agent's cards keep their own API** (`/veo-agent/cards`); the panel page joins the two lists. No server merge.
5. **Notes picture import stays Notion only** (design check).
6. **Asks first where the design said "alone"** (design check): reordering, course settings, watermark, course order, restore from the bin, short link edits, new short links to another site.

## Global Constraints

- **Screens wait for drawing:** the Confirm page (`/confirm/<id>`), the "Waiting for your OK" panel. Their API is built here. The page must not be framed (`frame-ancestors 'none'`): part of the page task.
- "Learners can see it" = the course is not a draft, and for a lesson's own things the lesson is shown. Decided at the call and again at the click.
- A request waits 24 hours; at most 30 open per person. Undo: 10 minutes, browser only.
- Fresh proof (code or passkey) for money and learner access: `pricing`, `access_rules`, `partial_offer_*`, `linked_course_*`.
- Confirm, Cancel, Undo: browser sign-in with the second step; never a token, never the VS Code sign-in.
- Uploads and video imports: 20 a day per person each. `retry_static_page`: 5 a day per course.
- `add_lesson` always makes a hidden lesson. `edit_lesson` refuses `isPublished` and `isPreview`.
- Both texts of a request are written by the server. The chat never gets the stored input, the page text or a raw route answer.
- No paid AI call. Tests through `test-turn`. Every shape in `@veolms/contracts`.

## Review Focus

1. **The in-process sign-in** (Task 1) must be impossible to reach from outside, and must not leak into another request that runs at the same time.
2. **Two clicks at once** (Task 3): the action runs once.
3. **A crash between "running" and "done"** (Task 3): the request must not stay "running" for ever, and must not run again.
4. **The thing changed after the ask, also when its version number did not** (Task 3): the click refuses.
5. **A learner opens a live course right after an AI `add_lesson`** (Task 5): the lesson is not there, by list, by address or by number.

---

### Task 1: Calling our own routes as the person

**Files:** Create `apps/api/src/middlewares/in-process-caller.ts`, `apps/api/src/modules/veo-ai/actions/act-as.ts`, `act-as.test.ts`. Modify `apps/api/src/middlewares/auth.middleware.ts`.

**Interfaces (produces):**

- `in-process-caller.ts`: `runAsCaller<T>(caller: { user: AuthenticatedUserContext; session: ... }, work: () => Promise<T>): Promise<T>` and `inProcessCaller(): caller | undefined` (one private `AsyncLocalStorage`).
- `authenticate` takes the in-process caller when there is one and does not look at cookies then.
- `act-as.ts`: `createActAs({ app, sessionService }): (actor: { id; connectionId? }, from?: { ip }) => AppCaller`, with `AppCaller = AppReader & { send(call: Call): Promise<unknown> }`, `AppReader = { get(path: string): Promise<unknown> }`, `Call = { method: "POST" | "PUT" | "PATCH" | "DELETE"; path: string; body?: Record<string, unknown> }`. Paths have no `/v1`. The answer is the route's `data`. A refusal becomes an `AppError` with the route's status, code, message and issues; 5xx becomes a plain `Error`.
- The made-up session carries `editor_token_id`, so `requireSession` refuses it: no AI path reaches account settings, sign-in or Confirm.

- [ ] Tests (a small Fastify app with the real middleware): the route sees the actor's user; a normal request made while an in-process one is running is 401; a `requireSession` route refuses the in-process caller (401 `SESSION_REQUIRED`); a 403 answer throws `AppError` 403 with the same code; a 500 answer throws no `AppError`.
- [ ] Run `unit:"src/modules/veo-ai/actions/*.test.ts"`: FAIL, module missing. Implement. PASS. Commit.

### Task 2: An action, and jobs that ask only when learners would see it

**Files:** Create `veo-ai/actions/action.ts`, `action.test.ts`. Modify `veo-ai/tools/registry.ts`, `registry.test.ts`, `mcp/doors.ts`, `mcp/doors.test.ts`, `tools/tool-services.ts`, `packages/contracts/src/veo-ai.ts`.

**Interfaces (produces):**

- `Look = { says: string; page?: string; live?: boolean; before?: Record<string, Json>; after?: Record<string, Json>; warning?: string }`. `says` goes to the chat, `page` (default `says`) only to our page, `warning` is not part of the fingerprint.
- `defineAction(spec)` returns a registry tool. `spec`: `{ door, action, does, example, input, permission, platformWide?, courseOf?, mode: "change" | "confirm" | "live", proof?, perDay?, look(api, input), calls(input, look): Call[], undo?(input, answers): Call[], answer?(answers) }`. Name = `<area>_<action>`.
- `stampOf(look): string` = SHA-256 over `says`, `page`, `live`, `before` with sorted keys.
- `changesOf(look, calls): { field; before; after }[]` for the page (after = `look.after`, else the calls' bodies without `version` and `expected*`).
- Registry: a tool of kind `change` may have `asks?(readServices, actor, input): Promise<PendingActionDraft | null>`. Null: needs `procodrr.write` and runs. A draft: needs `procodrr.confirm` and is saved as waiting. `mayUseTool(actor, tool)` lists such a tool when either right is held.
- `perDay` is counted from `veo_ai_tool_calls` (same person, tool, and course when the job has one; `ok` calls only); over it: 429 `VEO_AI_TOOL_LIMIT`.
- Default output: `veoAiActionDoneSchema = { done: true, id?: uuid }`.

- [ ] Tests: `live` action on a draft calls the route and makes no request; on a live thing makes a request and calls nothing; with only `procodrr.write` a live thing is 403 and nothing is made; with only `procodrr.confirm` a draft is 403; the fingerprint is the same for the same things in another key order and differs when a title differs; `warning` does not change it; the page's list holds before and after and no `version`.
- [ ] RED, implement, GREEN, commit.

### Task 3: The confirm API

**Files:** Create migration `<next>-pending-actions-running.ts`, `veo-ai/confirm/{confirm.service.ts,confirm.controller.ts,confirm.routes.ts}`, `packages/contracts/src/veo-ai-confirm.ts`, `apps/api/test/flows/98-mcp-confirm.flow.test.ts`, `test/flows/setup/flow-mcp.ts` (the connected person helper of flow 96, shared). Modify `pending-actions.{service,repository}.ts`, `account.tools.ts`, notifications (types, template, handler, push channel).

**Interfaces (produces):**

- States gain `running` and `undone`; columns `tool text`, `running_at`, `undone_at`, `undo jsonb`, `outcome text`. `running` for over 10 minutes reads as `failed`, outcome "It was cut off. Look at the course before you ask again."
- Routes (browser sign-in + second step, 404 with `MCP_ENABLED` off):
  - `GET /ai-actions` → `{ waiting: AiAction[], recent: AiAction[] }` (`recent`: decided in the last 24 hours, newest 20)
  - `GET /ai-actions/:id` → `AiActionDetail = AiAction & { changes: { field, before, after }[], warning, changed: boolean }`, sets `seen_at`
  - `POST /ai-actions/:id/confirm` `{ proof?: FreshProof }`; `POST .../cancel`; `POST .../undo` → `AiAction`
  - `AiAction = { id, appName, door, action, summary, proofNeeded, state, outcome, createdAt, expiresAt, undoUntil }`
- Order at the click: own and waiting (404/409) → AI apps switched on (403) → proof when asked (400 `PROOF_NEEDED`, 401 wrong) → look again and compare (409 `CONFIRM_CHANGED`, "This changed after your chat asked. Ask again.", state `failed`) → `waiting` to `running` in one update → run → `done` or `failed`.
- The answer to the chat gains `link: <WEB_URL>/confirm/<id>`; `check_confirm` gains `outcome` and `id` (of a made thing).
- Notice `ai.confirm_asked`: in the app and as a push, with the chat's text (codes, never names), to `/confirm/<id>`.

- [ ] Flow 98 with `publish_course` and `delete_lesson` (Task 4 entries, so write both together): ask changes nothing; the person gets one notice; Confirm with a `veo_key_` token is 401; from the VS Code sign-in 401; another person's id 404; Confirm publishes; a second Confirm 409 and one event only; two at once run once; a renamed course refuses; expiry; cancel; undo within 10 minutes and refused after; a request of a revoked connection cannot be confirmed; a person who lost the role gets 403 and the state says failed; proof asked and wrong.
- [ ] RED, implement, GREEN, commit.

### Task 4: Course, section and lesson actions

**Files:** Create `veo-ai/actions/{course-looks.ts,course.actions.ts,lesson.actions.ts}`, `packages/contracts/src/veo-ai-course-changes.ts`, `apps/api/test/flows/99-mcp-courses.flow.test.ts`. Modify `createCourseLessonRequestSchema` (+ `isPublished?: boolean`, default as today: shown), `curriculum.service.ts:createCourseLesson`, `tools/tools.ts`, `mcp/doors.ts` (`courses_change`, change doors without `readOnlyHint`), `MCP_GUIDE`.

| Action                                                                                                             | Mode    | Route                                                                        |
| ------------------------------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------------------- |
| `create_course`, `add_lesson` (hidden)                                                                             | change  | `POST /courses`, `POST .../sections/:s/lessons`                              |
| `edit_course`, `add_section`, `edit_section`, `reorder_sections`, `reorder_lessons`                                | live    | `/basics`, `/sections...`                                                    |
| `edit_lesson`, `set_lesson_content`, `add_resource`                                                                | live    | `/lessons/:l`, `/contents/:kind`, `/resources`                               |
| `restore_section`, `restore_lesson`, `restore_resource`                                                            | live    | `.../restore`                                                                |
| `publish_course` (with `notifyLearners`), `unpublish_course`, `notify_learners`, `archive_course`, `delete_course` | confirm | lifecycle routes; publish refuses at the ask when `/validation` lists issues |
| `delete_section`, `delete_lesson`, `remove_resource`                                                               | confirm | with undo; lists up to 20                                                    |
| `clear_lesson_content`, `publish_lesson`, `hide_lesson` (lists), `set_free_preview`                                | confirm | `PATCH .../lessons/:l` with only that field                                  |

- [ ] Flow 99: a section with three lessons on a draft course at once; the same on a live course waits for the section, and lessons arrive hidden (learner: not in the curriculum, 404 by id); `edit_lesson` with `isPublished` is refused; a foreign course is 403 for every action that takes a course (loop over the table); a lesson of another course is 404.
- [ ] Unit: every `confirm` action makes a draft and calls nothing; every `live` action is `live` on a published course (loop over the table with a fake reader).
- [ ] RED, implement, GREEN, commit.

### Task 5: Notes, includes, settings, price, access, links

**Files:** Create `veo-ai/actions/{course-extras.actions.ts,course-admin.actions.ts}`; contracts and flow 99 as above.

| Action                                                                                                           | Mode                                  |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `notes_import_image`, `add_include_option`, `edit_include_option`, `add_category`, `retry_static_page` (5 a day) | change                                |
| `add_include`, `edit_include`, `restore_include`, `reorder_includes`, `settings`, `watermark`                    | live                                  |
| `publish_notes` (page shows old and new text), `delete_notes` (undo), `restore_notes`                            | confirm                               |
| `delete_include` (undo), `delete_include_option`, `delete_category`                                              | confirm                               |
| `pricing`, `access_rules`, `partial_offer_add/edit/delete`, `linked_course_add/remove`                           | confirm + proof                       |
| `course_order`, `restore_from_bin`, `short_link_edit`, `short_link_delete`                                       | confirm                               |
| `short_link_add`                                                                                                 | live = the address is on another site |

- [ ] Flow 99: a price change without proof is 400, with proof it holds; settings on a live course wait; delete notes then undo brings the text back; an outside short link waits, an inside one does not; a creator does not see the admin-only actions in `help`.
- [ ] RED, implement, GREEN, commit.

### Task 6: Uploads, processing, YouTube

**Files:** Create `veo-ai/actions/media.actions.ts`; contracts; flow 99.

- `upload_link { courseId, filename, contentType, fileSize, type, visibility }` → up to 100 MB one address, above it `{ mediaId, partSize, partCount }`; `upload_parts { courseId, mediaId, partNumbers }`; `upload_done`, `upload_abort { courseId, mediaId }`. The course right is checked first; `upload_parts/done/abort` and `retry/cancel_processing` only for the person's own upload or a file this course uses.
- `retry_processing`, `cancel_processing`: change. `youtube_import { courseId, lessonId, url, rightsConfirmed: true }`: live, 20 a day; `youtube_retry`, `youtube_cancel`: change.

- [ ] Flow 99: a small upload ends attached to a draft lesson through `set_lesson_content`; a foreign course 403; another person's media 404; the 21st link of the day 429; an import without a lesson refused.
- [ ] RED, implement, GREEN, commit.

### Task 7: The whole list, review, report

- [ ] The list for an admin and a creator stays under 6,000 tokens; `output-fields.test.ts` covers the new jobs; flow 94's ownership walk covers the new actions.
- [ ] Unit of the feature, flows 92 to 99, `test:api`, flows 0 to 9, both typechecks, eslint.
- [ ] Fresh review of `feat/veoai-p2..feat/veoai-p3`; fix; report to `ailayers`.
