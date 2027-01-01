# VeoAI P5: Results, Learners and Money Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A staff person's own AI app can read results, learners and orders without ever getting a name, and can ask for access and money changes that wait for the person's click and code.

**Architecture:** Reads call our own `/v1` routes in-process as the person (`readAs`), so each route's own permission check holds, and return a short list of named fields with `learnerId`; the code step turns that into a learner code. Changes are `defineAction` entries whose input takes a learner code; the code becomes a learner id only inside the server, and the real name appears only on our own Confirm page (`page`), never in `says`.

**Tech Stack:** Fastify, Kysely, Zod 4, node:test, MCP SDK.

**Spec:** `docs/superpowers/specs/2026-12-22-veoai-chat-first-mcp-design.md` (3.6 to 3.8, 5, 6); `2026-12-24-veoai-design-check.md` wins where they differ.

## Global Constraints

- No answer, summary, error or stored request that an AI app can read holds a learner's name, email, phone, username, address, payment reference, UPI id, certificate code or free text a learner wrote.
- A learner is found only by a whole email, phone number or username (card VEO-6). No part matching, also in orders.
- Creators see only learners of their own courses and their own coupons; no orders.
- Money, learner access, helper accounts and certificates ask again for proof (`proof: true`).
- Everything in `learners_change` and `money_change` waits for a Confirm, except `storage_recount`.
- TA accounts are learners: a code, never a name.
- No screens. The Confirm page, the "Add learner" form with courses filled in and the payment screenshot on the page wait for the drawing.

## Review Focus

- A search that matches in part, or an email the person may not see, must say "not found" in the same words, so it cannot be used to guess.
- Two learner codes of two staff people for one learner: a code of someone else is "not found".
- A refund that changed between the ask and the click (partly refunded, paid out elsewhere) is refused.
- A learner deleted or renamed between the ask and the click.
- An error of a payment provider that repeats an email or phone number.

---

### Task 1: Learner codes both ways

**Files:** Modify `tools/learner-codes.ts`, `tools/tool-services.ts`, `tools/runner-deps.ts`, `tools/tools.repository.ts`, `actions/action.ts`. Create `tools/learners.ts`, test.

**Produces:** `learnerCodeSchema` (`/^L-[A-HJ-NP-Z2-9]{6}$/`), service `learner(actor, code): Promise<{ id: string; username: string; name: string }>` (404 `LEARNER_NOT_FOUND`), service `learnerIds(usernames): Promise<Map<string, string>>`, service `findLearner(term): Promise<string | null>` (the username of the one learner whose whole email, phone or username it is).

- [ ] Tests: another staff person's code is 404; a part of an email finds nothing; capital letters in an email do not matter; a staff account is not a learner; the pending request that is stored and read back holds the code, not the id or name.
- [ ] FAIL, implement, PASS, commit.

### Task 2: `learners_read` and `insights_read`

**Files:** Create `tools/learners-read.tools.ts`, `tools/insights-read.tools.ts`. Modify `tools/tools.ts`, `mcp/doors.ts`.

`learners_read`: `find` (`{ who }` whole email, phone or username, or `{ courseId?, status?, sortBy?, cursor? }`), `open` (`{ learner }`), `access`, `enrollments`, `storage`, `helpers`, `certificate_candidates` (`{ courseId }`, code, progress, has one).
`insights_read`: `dashboard`, `overview`, `revenue`, `courses`, `quiz_results`, `learner_quiz_report`, `lab_results`, `ai_usage`. `quiz_answers` gives right or wrong per question and no written answer.

- [ ] Tests (flow `102-mcp-learners.flow.test.ts`): two learners with names, emails and phones that stand out are nowhere in any answer of any read; a creator finds only their own learner; `sortBy: "name"` is not offered (it would give away the order of names).
- [ ] FAIL, implement, PASS, commit.

### Task 3: `learners_change`

**Files:** Create `actions/learners.actions.ts`, test.

With proof: `grant_access` (`{ learner, courseId, validUntil? }`), `revoke_access`, `restore_access`, `extend_access`, `make_helper`, `edit_helper`, `remove_helper`, `issue_certificate`, `revoke_certificate`, `restore_certificate`.
Confirm: `storage_limit`, `approve_storage`, `decline_storage`, `block_uploads`, `unblock_uploads`, `storage_default`. At once: `storage_recount`, `add_learner` (answers with the address of our own form; nothing is made).

- [ ] Tests: the chat text has the code and the page has the name; the click without a code is refused; a grant that changed since the ask is refused; after the click the learner opens the course; revoke says that no money goes back.
- [ ] FAIL, implement, PASS, commit.

### Task 4: `money_read`

**Files:** Create `tools/money-read.tools.ts`. Modify `tools/tools.ts`, `mcp/doors.ts`.

`orders` (course, status, dates, `learner`, whole `orderNumber`), `order_stats`, `open_order` (items, amounts, refunds without reason), `needs_refund`, `refund_requests`, `offline_payments`, `coupons`, `open_coupon`, `bundles`, `open_bundle`, `course_offers`, `gateway` (which one is on).

- [ ] Tests (flow `103-mcp-money.flow.test.ts`): no name, email, UPI id, transfer reference, gateway payment id or reason text in any answer; a creator gets `coupons` and is refused `orders`.
- [ ] FAIL, implement, PASS, commit.

### Task 5: `money_change`

**Files:** Create `actions/money.actions.ts`, test.

All with proof: `refund` (`{ orderId, amount?, keepAccess }`), `review_refund_request`, `verify_offline_payment`, `coupon_add`, `coupon_edit`, `coupon_delete`, `bundle_add`, `bundle_edit`, `bundle_delete`.

- [ ] The page of `refund` says the amount, what was refunded before, and whether the learner keeps the course. `before` holds the order's status, total and refunds so far, so a second refund in between is refused. The refund's own once-only key comes from the request, so a double click pays once.
- [ ] Tests: refund to the end with the test gateway; a second click gives no second refund; a rejected offline payment gives no access; coupon and bundle amounts are shown as money, not as paise.
- [ ] FAIL, implement, PASS, commit.

### Task 6: End of the stage

- [ ] Output field check for all new jobs; a sweep in both flows that runs every read as admin and searches the answers for the two learners' details.
- [ ] Unit tests, all flows, both typechecks, eslint. Fresh review of `feat/veoai-p4..feat/veoai-p5`; fix; report to `ailayers`.
