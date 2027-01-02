/**
 * Test helpers the browser tests call, on a port of their own. Nothing here
 * is part of the API: the web app never sees this port.
 *
 *   GET  /health                   the server is up
 *   GET  /emails/code?to=<email>   the sign-in code last emailed to <email>
 *   POST /courses                  writes a course (options of createCourse)
 *   POST /lesson-extras            gives a lesson a quiz, a practice question, resources
 *   POST /lesson-notes             writes (and publishes) a lesson's notes as its owner would
 *   POST /discussion-attachments   a learner's uploaded picture (a 1×1 PNG), ready to link
 *   POST /learning-notes           a learner posts a personal note (Markdown or a document)
 *   POST /learners                 signs a new learner up; returns their session
 *   POST /sessions                 signs an existing learner in again (another device)
 *   POST /admin-session            signs the administrator in; returns the session
 *   POST /ai-app-staff             an instructor with an authenticator app, AI apps switched on
 *   GET  /authenticator-code?secret=  the code that app shows now
 *   POST /grants                   staff give a learner a course
 *   POST /revocations              staff take a course away from a learner
 *   POST /unpublished-lessons      staff unpublish a lesson
 *   POST /subtitles                the caption script publishes a lesson's subtitles, and they are read for the search
 *   POST /quizzes                  staff write a quiz, publish it and attach it to a lesson
 *   POST /note-quizzes             staff write a quiz and publish it, attached to no lesson (a note's quiz)
 *   POST /quiz-removals            staff delete a quiz (a note that used it keeps its block)
 *   POST /note-labs                staff write and publish a function lab on a lesson (a note's lab)
 *   POST /payments/pay             the fake gateway takes a payment for an order
 *   GET  /cdn/requests?mediaId=    what the test CDN was asked for that video
 *   POST /notifications/run        the notification worker takes what is waiting
 *   POST /storage/uploads          a browser's upload reached storage (its bytes, optionally)
 *   GET  /storage/objects?key=     a stored file's bytes (base64)
 *
 * A session is handed back as a cookie, which the test puts in its browser:
 * a learner who is "already signed in" without typing a code every time.
 * Signing in by code is itself tested through the screens.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";

import { clearAllCaches } from "@veolms/api-core";
import type {
  CodingHint,
  CreateQuizQuestionRequest,
  Quiz,
  QuizAssignment,
  WorkshopAdmin,
} from "@veolms/contracts";

import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import type { CdnRequest } from "./cdn-server.ts";
import {
  signedInAdmin,
  signedUpLearner,
  type FlowApp,
  type FlowClient,
} from "../flows/setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourseOptions,
} from "../flows/setup/flow-courses.ts";
import { FLOW_ADMIN } from "../flows/setup/flow-fixtures.ts";
import { config } from "../../src/config.ts";
import { readNewSubtitles } from "../../src/modules/courses/lesson-search/lesson-search.worker.ts";
import { createNotificationProcessor } from "../../src/modules/notifications/index.ts";
import { listWorkshopAudienceUserIds } from "../../src/modules/workshops/workshop-audience.ts";
import { totpCode } from "../flows/setup/flow-mfa.ts";

const SESSION_COOKIE = "veolms-session";

/** What `POST /lesson-notes` writes: a note document, published or left as a draft. */
interface LessonNotes {
  courseId: string;
  lessonId: string;
  doc: unknown;
  publish?: boolean;
}

/** Whose picture `POST /discussion-attachments` stores, and where it was uploaded. */
interface LearnerUpload {
  ownerId: string;
  courseId: string;
  lessonId: string;
}

/** What `POST /learning-notes` posts: exactly one of `content` and `doc`. */
interface LearnerNote {
  /** The learner who writes it; signed in for the note. */
  email: string;
  courseId: string;
  lessonId: string;
  visibility: "public" | "private" | "unlisted";
  content?: string;
  doc?: unknown;
}

/** A 1×1 transparent PNG: every uploaded picture the tests stage. */
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** What `POST /lesson-extras` adds to one lesson of a course. */
interface LessonExtras {
  courseId: string;
  lessonId: string;
  /** A published quiz, attached to the lesson. */
  quiz?: boolean;
  /** One published coding practice question, on the lesson. */
  practice?: boolean;
  /** Titles of the downloadable files the lesson gets. */
  resources?: string[];
}

async function readJson(request: IncomingMessage): Promise<any> {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

function sessionOf(client: FlowClient) {
  const value = client.cookies.get(SESSION_COOKIE);
  if (!value) throw new Error("The sign-in left no session cookie.");
  return { name: SESSION_COOKIE, value };
}

export function startControlServer(
  port: number,
  flow: FlowApp,
  cdnRequests: CdnRequest[],
): Promise<Server> {
  // Staff actions are made by the administrator, signed in once.
  let admin: FlowClient | null = null;
  const staff = async () => (admin ??= await signedInAdmin(flow));

  const routes: Record<
    string,
    (url: URL, request: IncomingMessage) => Promise<unknown>
  > = {
    "GET /health": async () => ({ ok: true }),

    // Nothing runs background jobs here: a test says when notices go out.
    "POST /notifications/run": async () => {
      const worker = createNotificationProcessor({
        database: flow.database,
        email: flow.email,
        logger: flow.app.log,
        config,
        handlers: {
          listActiveCourseRecipientUserIds: async () => [],
          listWorkshopRegistrantUserIds: (workshopId: string) =>
            listWorkshopAudienceUserIds(
              flow.database,
              workshopId,
              async () => [],
            ),
        },
        recipients: {
          findRecipient: async (id: string) => {
            const user = await flow.database
              .selectFrom("users")
              .select(["id", "email"])
              .where("id", "=", id)
              .executeTakeFirst();
            return user;
          },
        },
      });
      for (let round = 0; round < 20; round += 1) {
        const result = await worker.process();
        if (result.outbox.processed === 0 && result.email.sent === 0) break;
      }
      return { ok: true };
    },

    "GET /emails/code": async (url) => ({
      code: flow.email.lastCodeFor(url.searchParams.get("to") ?? ""),
    }),

    // A browser sent a file to an upload link the API gave out: the test
    // stands in for storage (see fake-object-storage.ts) and receives it.
    // With `base64`, the file's bytes are kept (and read back below).
    "POST /storage/uploads": async (_url, request) => {
      const { url, base64 } = (await readJson(request)) as {
        url: string;
        base64?: string;
      };
      flow.storage.upload(
        url,
        base64 === undefined ? undefined : Buffer.from(base64, "base64"),
      );
      return { ok: true };
    },

    // A stored file's bytes, for a browser test standing in for storage
    // and the CDN when the page reads a file back.
    "GET /storage/objects": async (url) => {
      const found = flow.storage.bytesOf(url.searchParams.get("key") ?? "");
      return found
        ? {
            base64: found.bytes.toString("base64"),
            contentType: found.contentType,
          }
        : { base64: null, contentType: null };
    },

    "POST /courses": async (_url, request) =>
      createCourse(flow, (await readJson(request)) as FlowCourseOptions),

    "POST /lesson-extras": async (_url, request) => {
      const extras = (await readJson(request)) as LessonExtras;
      const admin = await staff();
      const { courseId, lessonId } = extras;
      const expect = (status: number, wanted: number, what: string) => {
        if (status !== wanted) throw new Error(`${what} answered ${status}`);
      };

      if (extras.quiz) {
        const created = await admin.post<{ id: string }>(
          "/v1/quizzes/complete",
          {
            title: "Menu quiz",
            questions: [
              {
                questionType: "single_choice",
                prompt: "2 + 2 = ?",
                points: 1,
                options: [
                  { text: "4", isCorrect: true },
                  { text: "5", isCorrect: false },
                ],
              },
            ],
          },
        );
        expect(created.status, 201, "Creating the quiz");
        const published = await admin.post<{
          versions: { id: string; publishedAt: string | null }[];
        }>(`/v1/quizzes/${created.body.data!.id}/publish`);
        expect(published.status, 200, "Publishing the quiz");
        const version = published.body.data!.versions.find(
          (entry) => entry.publishedAt,
        );
        const attached = await admin.post(
          `/v1/courses/${courseId}/lessons/${lessonId}/quiz-assignment`,
          { quizVersionId: version!.id },
        );
        expect(attached.status, 201, "Attaching the quiz");
      }

      if (extras.practice) {
        const exercise = await admin.post<{
          id: string;
          editable: { suiteHash: string };
        }>(`/v1/courses/${courseId}/coding-exercises`, {
          lessonId,
          title: "Explore arrays",
          kind: "function",
        });
        expect(exercise.status, 201, "Creating the practice question");
        const written = await admin.patch<{ editable: { suiteHash: string } }>(
          `/v1/coding-exercises/${exercise.body.data!.id}`,
          { statement: "Try a few array methods." },
        );
        expect(written.status, 200, "Writing the practice question");
        const published = await admin.post(
          `/v1/coding-exercises/${exercise.body.data!.id}/publish`,
          {
            suiteHash: written.body.data!.editable.suiteHash,
            solutionPassed: false,
            starterFailed: false,
          },
        );
        expect(published.status, 200, "Publishing the practice question");
      }

      for (const [index, title] of (extras.resources ?? []).entries()) {
        const mediaId = crypto.randomUUID();
        const storageKey = `protected/media/${mediaId}.pdf`;
        const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");
        await flow.database
          .insertInto("media_assets")
          .values({
            id: mediaId,
            owner_id: FLOW_ADMIN.id,
            type: "document",
            storage_provider: "s3",
            storage_key: storageKey,
            original_filename: `${title}.pdf`,
            mime_type: "application/pdf",
            size_bytes: bytes.length,
            width: null,
            height: null,
            duration_seconds: null,
            metadata: JSON.stringify({}),
            status: "uploaded",
            upload_id: null,
            upload_part_size: null,
          })
          .execute();
        flow.storage.put(storageKey, bytes, "application/pdf");
        await flow.database
          .insertInto("lesson_resources")
          .values({
            id: crypto.randomUUID(),
            lesson_id: lessonId,
            media_asset_id: mediaId,
            title,
            description: null,
            position: index + 1,
            created_at: new Date(),
          })
          .execute();
      }

      // As the course editor's saves do (see createCourse).
      clearAllCaches();
      return { ok: true };
    },

    "POST /lesson-notes": async (_url, request) => {
      const { courseId, lessonId, doc, publish } = (await readJson(
        request,
      )) as LessonNotes;
      const admin = await staff();
      const base = `/v1/courses/${courseId}/lessons/${lessonId}/notes`;
      const saved = await admin.put(`${base}/draft`, { doc });
      if (saved.status !== 200) {
        throw new Error(`Saving the notes answered ${saved.status}`);
      }
      if (publish) {
        const published = await admin.post(`${base}/publish`);
        if (published.status !== 200) {
          throw new Error(`Publishing the notes answered ${published.status}`);
        }
      }
      return { ok: true };
    },

    // A picture the learner uploaded (as a Notion picture brought into a
    // note becomes), stored as the upload route leaves it: ready, linked to
    // nothing yet.
    "POST /discussion-attachments": async (_url, request) => {
      const { ownerId, courseId, lessonId } = (await readJson(
        request,
      )) as LearnerUpload;
      const id = crypto.randomUUID();
      const storageKey = `protected/discussion-uploads/${id}.png`;
      const fileUrl = `/v1/discussion-uploads/${id}.png`;
      await flow.database
        .insertInto("learning_attachments")
        .values({
          id,
          owner_id: ownerId,
          target_type: null,
          target_id: null,
          kind: "image",
          storage_key: storageKey,
          file_name: "leaves.png",
          file_url: fileUrl,
          mime_type: "image/png",
          file_size: ONE_PIXEL_PNG.length,
          status: "ready",
          metadata: JSON.stringify({
            uploadedAt: new Date().toISOString(),
            courseId,
            lessonId,
            width: 1,
            height: 1,
          }),
        })
        .execute();
      flow.storage.put(storageKey, ONE_PIXEL_PNG, "image/png");
      return {
        id,
        kind: "image",
        fileName: "leaves.png",
        fileUrl,
        mimeType: "image/png",
        fileSize: ONE_PIXEL_PNG.length,
        width: 1,
        height: 1,
      };
    },

    "POST /learning-notes": async (_url, request) => {
      const { email, courseId, lessonId, visibility, content, doc } =
        (await readJson(request)) as LearnerNote;
      const learner = flow.visitor();
      const signedIn = await learner.signIn(email);
      if (signedIn.status !== 200) {
        throw new Error(`Signing in answered ${signedIn.status}`);
      }
      const created = await learner.post("/v1/notes", {
        courseId,
        lessonId,
        visibility,
        ...(content === undefined ? {} : { content }),
        ...(doc === undefined ? {} : { doc }),
      });
      if (created.status !== 201) {
        throw new Error(
          `Posting the note answered ${created.status}: ${JSON.stringify(created.body.error)}`,
        );
      }
      return created.body.data;
    },

    "POST /learners": async (_url, request) => {
      const { label } = await readJson(request);
      const { client, learner, userId } = await signedUpLearner(flow, label);
      return { ...learner, userId, session: sessionOf(client) };
    },

    // An instructor who may let an AI app in: AI apps are switched on, and
    // the account has an authenticator app (its secret is handed back).
    "POST /ai-app-staff": async (_url, request) => {
      const { label } = await readJson(request);
      const on = await (
        await staff()
      ).patch("/v1/platform/settings", { security: { allowAiApps: true } });
      if (on.status !== 200)
        throw new Error(`Switching AI apps on answered ${on.status}`);
      const { learner, userId } = await signedUpLearner(flow, label);
      await grantPlatformRole(flow.database, {
        userId,
        roleId: SYSTEM_ROLES.instructor.id,
      });
      clearAllCaches();
      const client = flow.visitor();
      await client.signIn(learner.email);
      const setup = await client.post<{ secret: string }>(
        "/v1/auth/totp/setup",
      );
      const { secret } = setup.body.data!;
      // Set up with the code before this one, so the present one is unused.
      const enabled = await client.post("/v1/auth/totp/enable", {
        secret,
        code: totpCode(secret, -1),
      });
      if (enabled.status !== 200)
        throw new Error(`Turning the code on answered ${enabled.status}`);
      return { ...learner, userId, secret, session: sessionOf(client) };
    },

    "GET /authenticator-code": async (url) => ({
      code: totpCode(url.searchParams.get("secret") ?? ""),
    }),

    // A course workshop with one live session (our own room, not a meeting
    // link) that is open for joining now, and a learner who has the course
    // and registered for the workshop.
    "POST /live-classes": async (_url, request) => {
      const { label } = await readJson(request);
      const author = await staff();
      const course = await createCourse(flow, {
        title: "Live class course",
        pricing: "free",
      });
      const minute = 60_000;
      const created = await author.post<WorkshopAdmin>("/v1/workshops/admin", {
        title: "Live class",
        summary: "A class in our own room.",
        courseId: course.id,
        sessions: [
          {
            startsAt: new Date(Date.now() + 10 * minute).toISOString(),
            endsAt: new Date(Date.now() + 70 * minute).toISOString(),
            timeZone: "Asia/Kolkata",
            delivery: "live",
            liveSeatCap: 100,
            joinUrl: null,
            passcode: null,
          },
        ],
      });
      if (created.status !== 201 || !created.body.data) {
        throw new Error(
          `Creating the workshop answered ${created.status}: ${JSON.stringify(created.body)}`,
        );
      }
      const published = await author.post<WorkshopAdmin>(
        `/v1/workshops/admin/${created.body.data.id}/publish`,
      );
      const workshop = published.body.data;
      if (published.status !== 200 || !workshop) {
        throw new Error(`Publishing the workshop answered ${published.status}`);
      }
      const { client, learner, userId } = await signedUpLearner(flow, label);
      const enrolled = await enrollForFree(client, course);
      const registered = await client.post(
        `/v1/workshops/${workshop.id}/register`,
      );
      if (enrolled.status !== 200 || registered.status !== 201) {
        throw new Error(
          `Enrolling answered ${enrolled.status}, registering ${registered.status}`,
        );
      }
      return {
        workshopId: workshop.id,
        workshopSlug: workshop.slug,
        sessionId: workshop.sessions[0]!.id,
        learner: { ...learner, userId, session: sessionOf(client) },
      };
    },

    // The host presses Start class.
    "POST /live-classes/start": async (_url, request) => {
      const { workshopId, sessionId } = await readJson(request);
      const started = await (
        await staff()
      ).post(`/v1/workshops/${workshopId}/sessions/${sessionId}/live/start`);
      if (started.status !== 200) {
        throw new Error(`Starting the class answered ${started.status}`);
      }
      return { ok: true };
    },

    "POST /sessions": async (_url, request) => {
      // The same learner signing in on another device: a session of its own.
      const { email } = await readJson(request);
      const client = flow.visitor();
      const response = await client.signIn(email);
      if (response.status !== 200) {
        throw new Error(`Signing in answered ${response.status}`);
      }
      return { session: sessionOf(client) };
    },

    "POST /admin-session": async () => {
      const client = await signedInAdmin(flow);
      return { session: sessionOf(client) };
    },

    "POST /grants": async (_url, request) => {
      const { userId, courseId } = await readJson(request);
      const response = await (
        await staff()
      ).post("/v1/access/grants", { userId, courseId });
      if (response.status !== 201) {
        throw new Error(`Granting answered ${response.status}`);
      }
      return { ok: true };
    },

    "POST /revocations": async (_url, request) => {
      const { userId, courseId } = await readJson(request);
      const response = await (
        await staff()
      ).delete(`/v1/access/users/${userId}/courses/${courseId}`);
      if (response.status !== 200) {
        throw new Error(`Revoking answered ${response.status}`);
      }
      return { ok: true };
    },

    // A quiz on a lesson, as staff leave it in the quiz editor: written,
    // published, and attached to the lesson with feedback after submitting
    // and the options not shuffled. The tries allowed are the API default
    // (one) unless `maxAttempts` is given.
    "POST /quizzes": async (_url, request) => {
      const {
        courseId,
        lessonId,
        title,
        questions,
        maxAttempts,
        timeLimitSeconds,
      } = (await readJson(request)) as {
        courseId: string;
        lessonId: string;
        title?: string;
        maxAttempts?: number;
        timeLimitSeconds?: number;
        questions: CreateQuizQuestionRequest[];
      };
      const author = await staff();

      const created = await author.post<Quiz>("/v1/quizzes/complete", {
        title: title ?? "Journey quiz",
        questions,
      });
      if (created.status !== 201 || !created.body.data) {
        throw new Error(
          `Creating the quiz answered ${created.status}: ${JSON.stringify(created.body)}`,
        );
      }
      const quizId = created.body.data.id;

      const published = await author.post<Quiz>(
        `/v1/quizzes/${quizId}/publish`,
        {},
      );
      if (published.status !== 200 || !published.body.data) {
        throw new Error(
          `Publishing the quiz answered ${published.status}: ${JSON.stringify(published.body)}`,
        );
      }
      // With no draft left, the version edits would go to is the one just
      // published: the questions learners answer.
      const version = published.body.data.editableVersion;
      if (!version?.publishedAt) {
        throw new Error("Publishing the quiz left no published version.");
      }

      const assigned = await author.post<QuizAssignment>(
        `/v1/courses/${courseId}/lessons/${lessonId}/quiz-assignment`,
        // Options in the order written, so a test can pick "the second
        // option" by its key; new assignments shuffle them otherwise.
        {
          quizVersionId: version.id,
          feedbackMode: "after_submit",
          shuffleOptions: false,
          ...(maxAttempts === undefined ? {} : { maxAttempts }),
          ...(timeLimitSeconds === undefined ? {} : { timeLimitSeconds }),
        },
      );
      if (assigned.status !== 201 || !assigned.body.data) {
        throw new Error(
          `Attaching the quiz answered ${assigned.status}: ${JSON.stringify(assigned.body)}`,
        );
      }

      return {
        quizId,
        assignmentId: assigned.body.data.id,
        questionIds: version.questions.map((question) => question.id),
      };
    },

    // A quiz for a note: written and published like the one above, but
    // attached to no lesson. A quiz with an assignment is a graded quiz, and
    // a note refuses it.
    "POST /note-quizzes": async (_url, request) => {
      const { title, questions } = (await readJson(request)) as {
        title?: string;
        questions: CreateQuizQuestionRequest[];
      };
      const author = await staff();
      const created = await author.post<Quiz>("/v1/quizzes/complete", {
        title: title ?? "Note quiz",
        questions,
      });
      if (created.status !== 201 || !created.body.data) {
        throw new Error(
          `Creating the quiz answered ${created.status}: ${JSON.stringify(created.body)}`,
        );
      }
      const quizId = created.body.data.id;
      const published = await author.post<Quiz>(
        `/v1/quizzes/${quizId}/publish`,
        {},
      );
      if (published.status !== 200 || !published.body.data) {
        throw new Error(
          `Publishing the quiz answered ${published.status}: ${JSON.stringify(published.body)}`,
        );
      }
      return {
        quizId,
        questionIds: published.body.data.editableVersion?.questions.map(
          (question) => question.id,
        ),
      };
    },

    "POST /quiz-removals": async (_url, request) => {
      const { quizId } = await readJson(request);
      const response = await (await staff()).delete(`/v1/quizzes/${quizId}`);
      if (response.status !== 200) {
        throw new Error(`Deleting the quiz answered ${response.status}`);
      }
      clearAllCaches();
      return { ok: true };
    },

    // A published function lab on a lesson: the starter code fails its
    // tests and the given answer passes them, as a lab is published.
    "POST /note-labs": async (_url, request) => {
      const {
        courseId,
        lessonId,
        title,
        statement,
        starter,
        answer,
        entry,
        noteOnly,
        hints,
      } = (await readJson(request)) as {
        courseId: string;
        lessonId: string;
        title: string;
        statement: string;
        starter: string;
        answer: string;
        entry: { file: string; name: string };
        /** Not in the learners' lab lists: opened from the notes only. */
        noteOnly?: boolean;
        hints?: (Pick<CodingHint, "id" | "body"> & Partial<CodingHint>)[];
      };
      const author = await staff();
      const created = await author.post<{ id: string }>(
        `/v1/courses/${courseId}/coding-exercises`,
        { lessonId, title, kind: "function", noteOnly },
      );
      if (created.status !== 201 || !created.body.data) {
        throw new Error(`Creating the lab answered ${created.status}`);
      }
      const exerciseId = created.body.data.id;
      const written = await author.patch<{ editable: { suiteHash: string } }>(
        `/v1/coding-exercises/${exerciseId}`,
        {
          statement,
          starterFiles: [{ path: entry.file, content: starter }],
          solutionFiles: [{ path: entry.file, content: answer }],
          entry,
          hints,
          tests: {
            format: "cases",
            cases: [
              {
                id: "double-two",
                name: "Doubles two",
                args: [2],
                expected: 4,
                compare: "deepEqual",
                hidden: false,
              },
              {
                id: "double-zero",
                name: "Doubles zero",
                args: [0],
                expected: 0,
                compare: "deepEqual",
                hidden: false,
              },
            ],
          },
        },
      );
      if (written.status !== 200 || !written.body.data) {
        throw new Error(
          `Writing the lab answered ${written.status}: ${JSON.stringify(written.body)}`,
        );
      }
      const published = await author.post(
        `/v1/coding-exercises/${exerciseId}/publish`,
        {
          suiteHash: written.body.data.editable.suiteHash,
          solutionPassed: true,
          starterFailed: true,
        },
      );
      if (published.status !== 200) {
        throw new Error(
          `Publishing the lab answered ${published.status}: ${JSON.stringify(published.body)}`,
        );
      }
      const exercises = await author.get<{
        exercises: {
          id: string;
          lectures: { assignmentId: string; lessonId: string }[];
        }[];
      }>(`/v1/courses/${courseId}/coding-exercises`);
      const assignmentId = exercises.body.data?.exercises
        .find((exercise) => exercise.id === exerciseId)
        ?.lectures.find(
          (lecture) => lecture.lessonId === lessonId,
        )?.assignmentId;
      if (!assignmentId) throw new Error("The lab has no assignment.");
      clearAllCaches();
      return { exerciseId, assignmentId };
    },

    "POST /unpublished-lessons": async (_url, request) => {
      const { courseId, lessonId } = await readJson(request);
      const saved = await (
        await staff()
      ).patch(`/v1/courses/${courseId}/lessons/${lessonId}`, {
        isPublished: false,
      });
      if (saved.status !== 200) {
        throw new Error(`Unpublishing the lesson answered ${saved.status}`);
      }
      return { ok: true };
    },

    "POST /subtitles": async (_url, request) => {
      const { lessonId, mediaId, language, vtt } = await readJson(request);
      const key = `protected/transcoded/${mediaId}/captions/${language}.vtt`;
      flow.storage.put(key, Buffer.from(vtt), "text/vtt");
      await flow.database
        .insertInto("lesson_subtitles")
        .values({
          id: crypto.randomUUID(),
          lesson_id: lessonId,
          media_asset_id: mediaId,
          language,
          label: language,
          kind: "captions",
          storage_key: key,
          source: "made-up",
          created_at: new Date(),
          updated_at: new Date(),
        })
        .execute();
      await readNewSubtitles({
        database: flow.database,
        services: flow.services,
        logger: flow.app.log,
      });
      return { ok: true };
    },

    "POST /payments/pay": async (_url, request) => {
      const { gatewayOrderId } = await readJson(request);
      return flow.gateway.pay(gatewayOrderId);
    },

    "GET /cdn/requests": async (url) => {
      const mediaId = url.searchParams.get("mediaId");
      return cdnRequests.filter((entry) => entry.mediaId === mediaId);
    },
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const route = routes[`${request.method} ${url.pathname}`];
    if (!route) {
      response.writeHead(404).end();
      return;
    }
    try {
      const result = await route(url, request);
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(result));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[control] ${request.method} ${url.pathname}: ${message}`);
      response.writeHead(500, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: message }));
    }
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
