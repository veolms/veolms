# VeoAI chat-first design: check against today's code (24 Dec 2026)

The approved design still holds in its overall shape, but it should not be built as written, because in places it would break your own two rules: no learner details go to an AI, and nothing reaches learners without your Confirm click.

Words used below:

- **AI app:** Claude, Codex or Gemini, connected to ProCodrr.
- **Confirm:** your click inside ProCodrr before something happens.
- **MFA:** the second sign-in step (passkey or authenticator code).
- **TA account:** a helper account, which is a learner's second account.
- **P2, P3 and so on:** the planned build parts.

## Changes for the builder

### Fix first: these break your rules or stop an app from working

- Check the person's permission for every AI job, also when no course is involved. [`tools/registry.ts` checks only if there is a course; most money and admin checks sit on the web routes; applies to many P2 reading jobs too]
- Ask for Confirm when learners would see the change at once: reordering, course settings (including downloads and hiding quizzes), pass mark, tries, time limit, watermark, restoring a published course, short link edits, course order, streak rules. [design 3.4, 3.5, 3.10 mark these "alone", against section 1]
- Ask for Confirm before changing a published lab or quiz title, description, difficulty, time limit or "show solution" rule. [coding `authoring.service.ts:381-396`; quiz `authoring.service.ts:486-490` write the live copy]
- Ask for Confirm on report status, or keep it in the app: its text is emailed to the learner. [`moderation.service.ts:477-489`, `notifications.templates.ts:556`]
- Let Gemini and Codex sign in: allow any path on the person's own computer, and label such apps "Unverified" instead of refusing their names. [design 2.2 allows only `/callback` and refuses "Gemini"; Gemini CLI's public source uses `/oauth/callback` and the name "Gemini CLI MCP Client"]
- Send no comment summaries to AI apps until the "share" switch exists and is on. [switch is planned for P7, the reading job ships in P2; `confusion.service.ts:216-225`]
- Treat TA accounts as learners: a code, never a name, and never counted as staff. [`ta-accounts.service.ts:226` copies the learner's name]
- Read a team group only if every past and present member is real staff; let the AI add only staff. [`rooms.service.ts:320-400` lets any account be added]
- Refuse Confirm if anything changed since the AI asked, by comparing the exact content shown on the page. [quiz and lab edits keep the same version id; lesson edits do not update the course time]

### Keeping learner details away from the AI

- Drop the text of forwarded messages and of quotes from other chats. [`messages.service.ts:564-640` copies them into staff chats]
- Replace "@Full Name" mentions of learners with their code. [`Composer.tsx:615` writes the full name, not the username]
- For tasks made from learner chats, replace title and description; clean all other staff-written text and leave out file names. [`tasks.service.ts:712-714` uses the message as the title]
- Never read the notices chat or assistant chats. [`ta-accounts.routes.ts:192`: TA sign-in codes arrive there]
- Each job lists exactly the fields it may return; also add the missed names to the safety filter (studentName, studentEmail, userId and others). [`learner-codes.ts:11-34`]
- Return staff and role names under clear labels such as "staffName". [the filter silently deletes every field called "name"]
- Send the AI only our own error messages; any other error becomes "Something went wrong". [`learner-codes.ts:120-129`]
- Remove usernames from notification links. [`notifications.handlers.ts:982-984`]
- Make "Open in ProCodrr" links use the learner code, not the username page. [`routeDescriptors.ts:778-780`]
- Give Confirm jobs a way to write learner codes, and never return the stored request, which holds real names. [`tool-services.ts`, `pending-actions.service.ts` get()]

### Confirm clicks and saved work

- Refuse the sign-in made from VS Code on Allow, Make a key, revoke, Confirm, Cancel and Undo; block these pages from being framed. [`editor-sign-in.service.ts` marks it MFA-checked; only `requireSession` refuses it]
- Ask for Confirm when a closed ticket, a meeting or a "new quiz" notice would reach a learner, or prevent the notice. [`support.service.ts:642`, `meetings.service.ts:123-198`, `assignment.service.ts:195`]
- Also ask for Confirm for new short links to other sites, clearing a chat, and renaming the notices sender or Veo Agent. [`links.rules.ts`, `ChatDialogs.tsx:90`]
- Keep a copy of the notes draft you wrote yourself before the AI saves over it. [`lesson-notes.service.ts:224-266` overwrites it; the design says a copy exists]
- Let one job either save at once (draft) or ask for Confirm (live course), and create new lessons already hidden. [`registry.ts`; `curriculum.service.ts:559` always publishes]
- Mark a request "running" before it runs, and handle batches that cannot be all-or-nothing. [services open their own database transactions]
- P3 must also build the fresh MFA check, the notification, the Confirm link and a test account with MFA. [none exist yet]
- Make AI jobs refresh public pages and send ticket notices as the web buttons do. [`support.routes.ts:67`]
- Correct the lab delete warning: a lab with learner work cannot be deleted, others can be restored. [coding `authoring.service.ts:532-557`]
- Limit uploads and video imports per day (start with 20 per person), require a lesson for imports, and ask for Confirm before turning AI on, changing model or effort, or raising or removing the budget. [`youtube-import.service.ts`; an empty budget means no cap. A checker wanted your view on this; 20 is a starting number you can change]

### Connecting an AI app (mostly P2)

- Put the connect and sign-in addresses where apps can find them, reply in the standard format, and add the missing libraries and web server rules. [`factory.ts` adds `/v1` and wraps replies; `deploy/Caddyfile` blocks `/.well-known/*`]
- Replace "password change" with "email or phone change", and drop password as proof. [the app has no passwords]
- On every AI call, check the account still exists, is still allowed staff, still has MFA, and the admin switch is on; also disconnect on these changes. [`mfa.service.ts:129-197` revokes nothing]
- Build the "Allow connected AI apps" admin switch in P2, off until turned on. [design 6.6; no part builds it]
- Write down and build the storage for apps and one-time sign-in codes: single use, about one minute, tied to person and app, with request limits. [design 2.4 lists only two tables]
- Enforce read, change and confirm rights per connection. [`registry.ts` has no such check yet]
- Show "Checked" only for known app websites; others show "Unverified" with their address. [any site can call itself "Claude"]
- Show the consent page every time, for every app. [design 2.4 allows a silent yes]
- On revoke, cancel that connection's waiting requests. [design is silent]
- Write new protection for fetching an app's web address; keep notes image import Notion-only. [`lesson-notes.image-import.ts`]
- Give each connection a lower limit than the person, or drop the sentence. [design 6.4: equal limits protect nothing]
- For the claude.ai test through a temporary public address, switch off every test sign-in shortcut and use no real provider keys. [`packages/config/src/index.ts`]

### Small corrections

- State one rule: every connection and key needs MFA. [design 2.2, 2.3 and 2.4 disagree]
- Decide each person's job list by their actual permissions, not "admin or creator". [`contracts/src/permissions.ts`]
- Fix the service file names in sections 3.4, 3.9 and 3.10. [e.g. `resendInvitation` is in `invitations.service.ts:391`]
- Update video upload for VeoLMS Media and add the lock screen picture. [`media.service.ts:618-624`]
- Use new test file numbers. [the design's numbers are taken]

## Needs your answer

### 1. How should the AI find a learner?

**Decided by Adarsh, 24 Dec 2026 (card VEO-6): exact match only.**

**Recommended:** only by a whole email, phone number or username, matched exactly.

**Why:** with part-matching, the AI, or someone with a stolen key, can work out emails and phone numbers letter by letter from which learner codes come back.

- **Exact only:** you cannot say "find Riya". The AI sees whatever you type to it. Order search works the same way.
- **Keep part and name search:** easier to use, but your "no learner details to AI" rule is not true.

### 2. How careful should connecting a new AI app be?

**Decided by Adarsh, 24 Dec 2026 (card VEO-7): yes, ask for the code and send a notice.**

**Recommended:** ask for your MFA code at "Allow" and "Make a key", and send you a notice each time.

**Why:** today anyone at your open session could make a key that works for 90 days, and you would not be told.

- **Yes:** one extra code per connection, plus a notice. The 90 days count from that code.
- **No:** connecting is one step quicker. The 90-day start needs another rule, because the sign-in code time is not saved today.

### 3. Should marketing (email and WhatsApp campaigns) be usable from chat?

**Decided by Adarsh, 24 Dec 2026 (card VEO-8): not now.**

**Recommended:** not in this build.

**Why:** it is new in the app, the design never mentions it, it messages many people, WhatsApp can cost money, and its lists hold names, emails and numbers.

- **Not now:** you keep doing marketing in the app. Chat can still show counts.
- **Add later as its own part:** chat shows reports and writes drafts; every send needs Confirm; no lists of people go to the AI.

## Checked and fine

- The claude.ai test plan in 7.1 works with ordinary setup; that complaint was dropped.
- Published notes are kept apart from drafts, so learners' copy is safe from a draft save.
- The seven AI jobs built so far return only a few listed fields, so the filter gaps do not leak through them today.
- The design already asks for permission and rights checks on each call; the work is to build them fully.
- Not checked: how procodrr.com routes the new addresses, and which Gemini or Codex versions people have installed.
