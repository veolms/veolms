# Course certificates

A learner who finishes a course's share of lessons gets its certificate, in
their profile name: issued and emailed automatically, or claimed by them
when the academy turns that off. Staff can also issue one by hand. Anyone can check a certificate at
`/verify/<code>`; the QR code on every PDF opens that page.

## Rules

- **Unlock.** A course gives certificates when `course_settings.certificate_enabled`
  is on. A learner unlocks one at the course's share of the published
  lessons finished: `course_certificate_settings.threshold_percent` when the
  course sets its own, else the academy's
  (`certificate_academy_settings.threshold_percent`, 95 by default, 50–100). A lesson counts
  at 99.5% or more; a quiz lesson counts once its quiz is passed.
  - The course needs at least 3 published lessons.
  - The learner must take the whole course: a live grant to all of it, or a
    published free course open to everyone. A link that opens only some
    sections does not count.
  - The watching must be plausible (`certificate-watch-check.ts`), because
    progress is what the page reports. A quarter of the finished videos'
    length (a day at most) must have passed since the server first saw the
    learner in the course, and the server must have handed out the video of
    half of those lessons (`lesson_playback_records`), or credited playing
    time for a tenth of their length. Courses without video ask neither.
    Until then the status is `locked` with a `hold`. Issue by hand ignores
    it.
  - The first time a learner is seen at the threshold is kept in
    `certificate_unlocks`. Lessons added later, or a lesson reset when a
    video is attached, cannot take an unclaimed certificate away.
- **Issue.** The name printed is the learner's profile name, never typed
  in. It must be in English letters (accents allowed): the script font has
  no other alphabet, and a printed name must never show empty boxes.
  - **Automatically** (`certificate_academy_settings.auto_issue`, on by
    default): a lesson saved at 99.5% or more publishes
    `learning.lesson_completed`; the notification worker then issues the
    certificate if the learner reached the share. Opening the course does the
    same, as a backstop.
  - **Claimed** by the learner from the course page when automatic issue is
    off.
  - **By hand** (`POST /certificates/admin/courses/:id/issue`, staff with
    `certificate.issue`): to any enrolled learner, whatever their progress.
    `issued_by` records who.
  - A claim is issued once. An advisory lock, plus a partial unique index on
    `(user_id, course_id) where status = 'active'`, gives double clicks, two
    tabs and both API servers the same certificate.
  - `certificate.generated` goes out through the outbox in the same
    transaction. Its email carries the PDF, drawn when the email is sent.
- **Snapshot.** What is printed and shown is copied into the row when the
  certificate is claimed. Later course renames, a lower progress, or a new
  display name do not change it. The row stores:
  - the name, course title and academy name;
  - the site address, the template and its version;
  - the issue date in Asia/Kolkata.
- **Name corrections.** The owner may correct the name twice. The code stays
  the same (links and QR codes keep working); `revision` goes up.
- **Revoke and restore** (`certificate.revoke`).
  - The public page then says "revoked" and when, never why.
  - The owner can no longer download it.
  - Restore puts it back unless the learner holds another active
    certificate for the course.
- **Course purge and account deletion.**
  - `course_id` and `user_id` are set null; the certificate stays.
  - A certificate without its learner no longer shows the name publicly.
- **Codes.** 16 Crockford base32 characters (80 random bits). Typed or
  followed codes are read in any case, with or without dashes, with O read
  as 0 and I/L as 1. Unknown and malformed codes get the same 404.

## PDF

- The built-in design (`render/builtin-design.ts`, template version 6) is
  a navy certificate (finalised 26-27 Nov 2026):
  - its background (`assets/navy-sheet.jpg`, the owner's 16:9 artwork made
    A4 by adding rows only in plain navy above and below the wave) is
    artwork only (navy, frame, wave; no text);
  - every word is drawn by pdfkit: the fixed text ("Certificate of
    Completion" and its gold rule, "AWARDED TO", "In recognition of
    successful completion of", the signature's gold rule and under it
    the signer's name and title, or the academy's name without a signer) and the certificate's details (name, course and
    its line, issue date, QR code, "Verify Certificate", `<site>/verify`,
    the certificate ID). Ligatures are off so the text reads correctly when
    searched or copied;
  - the badge and the signature are the academy's uploads. Without them, an
    academy that was set up before migration `20261228120000` keeps the old
    built-in ones (`legacy_signature`, `legacy_badge`), with Anurag Singh's
    name and title unless a signer is saved; each can be turned off. Any other
    academy prints neither. On the default background the old ones are JPEG
    tiles (`badge-procodrr.jpg`, `signature-anurag.jpg`), on an uploaded one
    their transparent PNGs.
- Platform > Certificates takes three images (`/certificates/settings/{signature,badge,background}`):
  - signature: PNG/JPEG, 300 px wide or more, 2 MB at most (white ink for
    the navy design); printed on the built-in design and on uploaded designs
    whose layout places it;
  - badge: 400 px wide or more, 5 MB at most; fitted into the seal's place;
  - background: 1600 px wide or more, 10 MB at most, landscape near A4's
    shape (1.3 to 1.55 wide per tall); it covers the page, artwork only.
    Removing the background brings the design's own back, and removing the
    others the old built-in ones, where the academy has them. Each is checked by drawing a
    certificate with it before it is saved.
- `/verify` (web, public) is where the printed ID is typed; it opens
  `/verify/<code>`.
- Uploaded designs are drawn by `render/certificate-pdf.ts` from their
  layout. Fonts live in `templates/procodrr-classic/fonts/` (SIL OFL,
  licences beside them).
- Nothing is stored. Each download draws the page again from the snapshot,
  in one background thread per API process (`render/certificate-render-pool.ts`):
  - about 90 ms of CPU per page;
  - at most 20 waiting before a 503;
  - a 15 s timeout;
  - the thread stops after 5 idle minutes.
- The download ETag is code, revision, the design version (for the
  built-in design, the template version), the uploads' version and the
  course line, so any change is drawn again.
- Bump `CERTIFICATE_TEMPLATE.version` for any change that alters the
  built-in design.

## Link previews

`apps/web/cloudflare/certificate-meta.js`, in the website Worker, writes a
certificate's title and description into the app shell for
`/verify/<code>`. LinkedIn, WhatsApp and X then show who completed which
course. It needs the Worker's `LINKS_API_URL`.

## Settings

- `CERTIFICATE_LINKEDIN_ORGANIZATION_ID` (optional): the academy's LinkedIn
  company page id. "Add to LinkedIn profile" then links the entry to the page.

## Tests

- `certificates.test.ts`: codes, names, the date, the PDF.
- `apps/api/test/flows/27-certificates.flow.test.ts`: unlock, claim, PDF,
  public check, corrections, staff, threshold.
- `28-certificate-designs.flow.test.ts`: designs.
- `29-certificate-automation.flow.test.ts`: the 95% default, automatic
  issue with the emailed PDF, issue by hand, the signature.

## Academy settings (Platform > Certificates)

- `GET/PUT /certificates/settings` (administrators,
  `platform.settings.update`): the share courses ask for unless they set
  their own, and automatic issue.
- **Signature:** a PNG or JPEG (at least 300 px wide, 2 MB at most) uploaded
  to `protected/certificate-signatures/`. It is printed where each design's
  `layout.signature` says; on the built-in design it stands above the signature's
  rule. Read once per process and cached; a signature that cannot be
  read is left off rather than failing the certificate.

## Designs (Platform > Certificates)

- **Who:** administrators (`platform.settings.update`) upload blank certificate sheets: a PDF, or a PNG/JPEG at least 1600 px on
  its long side, up to 15 MB.
- **Upload:** the browser uploads straight to storage
  (`protected/certificate-designs/<id>.<ext>`). `POST /certificates/designs`
  then checks the file before saving it:
  - its own bytes match its type;
  - a PDF is readable, not password-protected and not rotated (its first
    page is used);
  - a sample certificate is drawn on it.
    A file that fails is deleted.
- **Layout:** each design has its own `layout`. It sets where the name,
  course line, date, code, verify text and QR code go, as fractions of the
  page, with font, size, colour and alignment (`certificate-design.ts` in
  contracts).
- **One finalised design.** An advisory lock and a partial unique index keep
  exactly one active. Every download is drawn on the design finalised at
  that moment; with none finalised, on the built-in design.
  `certificates.design_id` records the design active at issue.
- **Drawing:**
  - Uploaded PDFs keep their vector page. The details are drawn with
    pdfkit and laid over it with pdf-lib's page embedding (no pdf-lib text
    layout).
  - Uploaded images are drawn full-page under the details.
- **Reliability:**
  - a sheet is read once per process and cached, with one retry;
  - a design whose file cannot be read is never finalised;
  - the finalised design cannot be deleted;
  - the download ETag includes the design and its version.
- **Storage:** only the uploaded sheet is stored, never a generated PDF.
