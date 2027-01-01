# VeoAI P7: Platform Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin's own AI app can read and change the platform's settings; what learners see, money and privacy wait for the click. An admin sees and ends every connected AI app. Comment summaries reach AI apps only when an admin has switched that on.

**Architecture:** `readsBehind("platform_read")` and `defineAction` over our own routes, as in P3 to P6. One new column, `ai_settings.share_confusion_summaries` (off), read by `get_confusion_summary` for calls over MCP. Two new routes for the admin list of connections, browser sign-in with second step only.

**Tech Stack:** Fastify, Kysely, Zod 4, node:test, MCP SDK.

**Spec:** `docs/superpowers/specs/2026-12-22-veoai-chat-first-mcp-design.md` (3.10, 3.11, 6.6); `2026-12-24-veoai-design-check.md` wins where they differ.

## Global Constraints

- Admin only: every job names a `platform.*` or `chat.manage` permission and is `platformWide`.
- "AI provider keys, payment gateway keys: secrets would pass through the AI company." No key, last four digits or workspace id in any answer; no field for them in any input.
- `allowAiApps` is not changed through an AI app: the switch over all apps stays with the person.
- "Share confusion summaries with connected apps", off by default; a summary goes out only when "use learner comments" is on too.
- "`site_rebuild`: at most 2 a day."
- Money and privacy ask again for proof: `ai_budget_raise`, `ai_model_add` (its prices count against the budget), `ai_learner_comments_on`, `ai_share_summaries_on`, `invoice_details`, `learner_security`, `chat_rules` (a shorter time deletes messages), `legal_page_reset`.
- No screens.

## Review Focus

- A key, its last digits or the workspace id in an answer, an error or the AI test's message.
- A budget set to "none" or to more through the at-once action; a model with price 0 that makes the budget meaningless.
- Two people changing the home page: the app's save must not undo the other's (the route saves the whole page).
- The share switch turned off: the next call gets nothing, also from a cached answer.
- An instructor, a course manager or an ended admin calling any of it, or listing others' connections.

---

### Task 1: The share switch

**Files:** Create `packages/database/migrations/20261226100000-share-confusion-summaries.ts`. Modify `packages/database/src/schema/ai.schema.ts`, `packages/contracts/src/ai.ts` (`shareConfusionSummaries` in both schemas), `ai/ai.service.ts`, `tools/tool-services.ts`, `tools/tools.ts` (`sharesSummaries(): Promise<boolean>`), `tools/lecture.tools.ts`.

- [ ] Test: over MCP nothing while either switch is off (and nothing is read), the stored summary when both are on. FAIL, implement, PASS, commit.

### Task 2: All connections, for admins

**Files:** Modify `packages/contracts/src/ai-connections.ts`, `auth/ai-connections/*`.

**Produces:** `GET /v1/platform/ai-connections` (`platform.settings.read`): `{ connections: (AiConnection & { staff: { id, name } })[] }`, live ones only. `DELETE /v1/platform/ai-connections/:id` (`platform.settings.update`): `{ revoked: true }`, 404 when none.

- [ ] Flow 106: an admin sees a teacher's app and ends it, the app's next call is signed out; a teacher and an AI app's own key get neither route.

### Task 3: `platform_read`

**Files:** Create `tools/platform-read.tools.ts`. Modify `tools/tools.ts`, `mcp/doors.ts`.

`settings`, `brand`, `home_page`, `home_options`, `home_videos {courseId}`, `home_discussions`, `legal_pages`, `legal_page {slug}`, `site_rebuild_status`, `ai_settings`, `chat_settings`, `notices_sender`, `veo_agent_profile`.

- [ ] Flow 106: every read works for an admin and none for a teacher; no key, last four digits, learner name or comment text.

### Task 4: `platform_change`

**Files:** Create `actions/platform.actions.ts`, test.

At once: `look_and_streak`, `ai_settings` (budget lower only, switches off only), `ai_test`, `site_rebuild`, `chat_settings`, `notices_sender_name`, `veo_agent_name`.
Confirm: `brand`, `home_page` (sections given are merged into the page as it is), `home_discussion`, `legal_page_save` (whole text, or `edits` of exact old and new text), `ai_model_remove`. With proof: the list above.

- [ ] Flow 106: streak at once; security and invoice wait and need a code; a budget raise through `ai_settings` is refused; a home page changed by someone else meanwhile refuses the click; a third rebuild in a day is refused.

### Task 5: End of the stage

- [ ] Output field check, unit tests, all flows, both typechecks, eslint. Fresh review of `feat/veoai-p6..feat/veoai-p7`; fix; report to `ailayers`.
