import type { Permission } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import { sql, type Kysely } from "kysely";
import { mapWithConcurrency } from "../../../lib/concurrency.ts";
import { AppError } from "../../../lib/errors.ts";
import { COURSE_ADMIN_ACTIONS } from "../actions/course-admin.actions.ts";
import { COURSE_EXTRAS_ACTIONS } from "../actions/course-extras.actions.ts";
import { COURSE_ACTIONS } from "../actions/course.actions.ts";
import { LESSON_ACTIONS } from "../actions/lesson.actions.ts";
import { MEDIA_ACTIONS } from "../actions/media.actions.ts";
import { INSIGHTS_READS } from "./insights-read.tools.ts";
import { LEARNERS_READS } from "./learners-read.tools.ts";
import { sumOtherCountedRefunds } from "../../commerce/refunds/refund.repository.ts";
import { learnerNotFound } from "./learner-codes.ts";
import { MONEY_ACTIONS } from "../actions/money.actions.ts";
import { MONEY_READS } from "./money-read.tools.ts";
import { LEARNERS_ACTIONS } from "../actions/learners.actions.ts";
import { TEACHING_ACTIONS } from "../actions/teaching.actions.ts";
import { createAuthorizationService } from "../../authorization/authorization.service.ts";
import { assertCanManageCourse } from "../../quizzes/shared/quiz.types.ts";
import { doorsOf, jobAllowed } from "../mcp/doors.ts";
import { checkConfirm, whoami } from "./account.tools.ts";
import {
  coursesSettings,
  coursesAccessAndPrice,
  coursesIncludeOptions,
  coursesCategories,
  coursesMediaStatus,
  coursesUploadStatus,
  coursesStaticPageStatus,
  coursesBin,
  coursesShortLinks,
} from "./course-admin-read.tools.ts";
import {
  coursesOpen,
  coursesCatalogue,
  coursesPublicPage,
  coursesHomePreview,
  coursesCheckBeforePublish,
  coursesPreview,
  coursesUses,
  coursesLessonContent,
  coursesNotesDraft,
  coursesNotesLinkOptions,
  coursesContentLink,
} from "./course-read.tools.ts";
import { getCourseOutline, listMyCourses } from "./courses.tools.ts";
import { getConfusionSummary, getLectureMaterial } from "./lecture.tools.ts";
import { getHouseStandard } from "./house-standard.ts";
import { checkQuizTool, saveQuizDraft } from "./quiz.tools.ts";
import type { AnyTool, ToolActor, ToolRunnerDeps } from "./registry.ts";
import { claimCall, finishCall } from "./tool-calls.repository.ts";
import {
  codesFor,
  learnersAmong,
  idsOfUsernames,
  learnerOf,
  usernamesLike,
} from "./learner-codes.repository.ts";
import { createPendingActionService } from "../confirm/pending-actions.service.ts";
import { hidesNothing } from "./staff-text.ts";
import { writtenByStaff } from "./staff-messages.repository.ts";
import { supportTicketNow } from "./support-ticket.repository.ts";
import { COMMS_ACTIONS } from "../actions/comms.actions.ts";
import { TEAM_ACTIONS } from "../actions/team.actions.ts";
import { WORKSHOP_ACTIONS } from "../actions/workshops.actions.ts";
import { PLATFORM_ACTIONS } from "../actions/platform.actions.ts";
import { PLATFORM_READS } from "./platform-read.tools.ts";
import { TEAM_READS } from "./team-read.tools.ts";
import { COMMS_READS } from "./comms-read.tools.ts";
import { TEACHING_READS } from "./teaching-read.tools.ts";
import { checkLab, saveLabDraft } from "./lab.tools.ts";
import { checkNote, saveNoteDraft } from "./note.tools.ts";
import { readTranscript } from "../context/lecture-context.ts";
import { deleteDraft, insertDraft } from "../drafts/drafts.repository.ts";
import {
  findDeletedPart,
  findFileName,
  isPartSoldAlone,
  listJustSent,
  listStoredKeys,
  listOpenImports,
  findLessonQuizId,
  findStaffName,
  listLessonFlags,
  listLessonQuizLatestPrompts,
} from "./tools.repository.ts";
import { listLiveQuizQuestions } from "../context/lesson-quiz.repository.ts";
import type { ReadToolServices, ToolServices } from "./tool-services.ts";

/** Every VeoAI tool. Short on purpose: each one costs tokens in MCP later. */
export const VEO_AI_TOOLS: readonly AnyTool<ToolServices, ReadToolServices>[] =
  [
    whoami,
    checkConfirm,
    listMyCourses,
    getCourseOutline,
    getLectureMaterial,
    getConfusionSummary,
    getHouseStandard,
    checkQuizTool,
    saveQuizDraft,
    coursesOpen,
    coursesCatalogue,
    coursesPublicPage,
    coursesHomePreview,
    coursesCheckBeforePublish,
    coursesPreview,
    coursesUses,
    coursesLessonContent,
    coursesNotesDraft,
    coursesNotesLinkOptions,
    coursesContentLink,
    coursesSettings,
    coursesAccessAndPrice,
    coursesIncludeOptions,
    coursesCategories,
    coursesMediaStatus,
    coursesUploadStatus,
    coursesStaticPageStatus,
    coursesBin,
    coursesShortLinks,
    ...COURSE_ACTIONS,
    ...LESSON_ACTIONS,
    ...COURSE_EXTRAS_ACTIONS,
    ...COURSE_ADMIN_ACTIONS,
    ...MEDIA_ACTIONS,
    ...TEACHING_READS,
    ...LEARNERS_READS,
    ...INSIGHTS_READS,
    ...LEARNERS_ACTIONS,
    ...MONEY_READS,
    ...MONEY_ACTIONS,
    ...COMMS_READS,
    ...COMMS_ACTIONS,
    ...TEAM_READS,
    ...TEAM_ACTIONS,
    ...WORKSHOP_ACTIONS,
    ...PLATFORM_READS,
    ...PLATFORM_ACTIONS,
    ...TEACHING_ACTIONS,
    checkNote,
    saveNoteDraft,
    checkLab,
    saveLabDraft,
  ];

// shortcut: every save in this process waits for the one before it, on any
// lecture; queue per lecture if teachers ever save often enough to notice.
let lastSave: Promise<unknown> = Promise.resolve();

/** The runner's wiring: the audit table, the editors' course rule. */
export function createToolRunnerDeps(
  database: Kysely<Database>,
  built: Omit<
    ToolServices,
    | "lessonFlags"
    | "livePrompts"
    | "lessonQuizId"
    | "assertCanManage"
    | "oneSaveAtATime"
    | "pendingActions"
    | "staffCard"
    | "readAs"
    | "deletedPart"
    | "fileName"
    | "openImports"
    | "justSent"
    | "storedFiles"
    | "refundedSoFar"
    | "supportTicket"
    | "learner"
    | "usernamesLike"
    | "idsOfUsernames"
    | "learnersAmong"
    | "writtenByStaff"
    | "assertShownWhole"
    | "transcript"
    | "keepDraft"
    | "dropDraft"
  >,
): ToolRunnerDeps<ToolServices, ReadToolServices> & {
  /** The jobs this person may use through this connection, now. */
  allowedJobs: (
    actor: ToolActor,
  ) => Promise<AnyTool<ToolServices, ReadToolServices>[]>;
} {
  const pendingActions = createPendingActionService({ database });
  const allowedJobs = async (actor: ToolActor) => {
    const granted = await createAuthorizationService(database).getCapabilities({
      userId: actor.id,
    });
    return VEO_AI_TOOLS.filter((job) => jobAllowed(job, actor, granted));
  };
  const assertAllowed = async (
    actor: { id: string },
    permission: Permission,
    platformWide?: boolean,
  ) => {
    const decision = await createAuthorizationService(database).check({
      userId: actor.id,
      permission,
      platformWide,
    });
    if (!decision.allowed)
      throw new AppError(403, "FORBIDDEN", "You cannot do this.");
  };
  const services: ToolServices = {
    ...built,
    pendingActions,
    // Only `get` goes along: a look must not be able to change anything.
    readAs: (actor) => ({ get: built.actAs(actor).get }),
    deletedPart: async (courseId, kind, id) => {
      const part = await findDeletedPart(database, courseId, kind, id);
      if (!part)
        throw new AppError(
          404,
          "NOT_DELETED",
          `This course has no deleted ${kind} with that id.`,
        );
      return part;
    },
    fileName: (courseId, mediaId, userId) =>
      findFileName(database, courseId, mediaId, userId),
    openImports: (courseId) => listOpenImports(database, courseId),
    justSent: (mediaIds, userId) => listJustSent(database, mediaIds, userId),
    supportTicket: (ticketId) => supportTicketNow(database, ticketId),
    refundedSoFar: (orderId) => sumOtherCountedRefunds(database, orderId),
    storedFiles: async (mediaIds) => {
      const { storage } = built;
      if (!storage) return {};
      const files = await listStoredKeys(database, mediaIds);
      return Object.fromEntries(
        await mapWithConcurrency(files, 8, async ({ id, storage_key }) => {
          const head = await storage.headObject(storage_key);
          return [
            id,
            head ? `${head.contentLength} ${head.etag}` : "not there",
          ] as const;
        }),
      );
    },
    learner: async (staffId, code) => {
      const found = await learnerOf(database, staffId, code);
      if (!found) throw learnerNotFound();
      return found;
    },
    writtenByStaff: (messages) => writtenByStaff(database, messages),
    learnersAmong: async (ids) =>
      new Set((await learnersAmong(database, { ids })).map((one) => one.id)),
    assertShownWhole: async (text) => {
      const codesOf = async (usernames: readonly string[]) =>
        new Map(
          (await learnersAmong(database, { usernames })).map((one) => [
            one.username,
            "hidden",
          ]),
        );
      if (text && !(await hidesNothing(text, codesOf)))
        throw new AppError(
          409,
          "HAS_HIDDEN_DETAILS",
          "This text holds an email, phone number or learner that you see hidden. Changing it here would lose that: the person edits it in ProCodrr.",
        );
    },
    usernamesLike: (term) => usernamesLike(database, term),
    idsOfUsernames: (usernames) => idsOfUsernames(database, usernames),
    staffCard: async (actor) => {
      const [staffName, jobs] = await Promise.all([
        findStaffName(database, actor.id),
        allowedJobs(actor),
      ]);
      return { staffName, doors: doorsOf(jobs) };
    },
    lessonFlags: (lessonIds) => listLessonFlags(database, lessonIds),
    livePrompts: async (courseId, lessonId) => {
      const [live, latest] = await Promise.all([
        listLiveQuizQuestions(database, courseId, lessonId),
        listLessonQuizLatestPrompts(database, courseId, lessonId),
      ]);
      return [...live.map((question) => question.prompt), ...latest];
    },
    transcript: async (courseId, lessonId) => {
      const lesson = await built.courseService.findLessonById(
        courseId,
        lessonId,
      );
      return await readTranscript(
        built,
        lessonId,
        lesson?.content_media_id ?? null,
      );
    },
    keepDraft: (actor, draft) => insertDraft(database, actor, draft),
    dropDraft: (id) => deleteDraft(database, id),
    lessonQuizId: (courseId, lessonId) =>
      findLessonQuizId(database, courseId, lessonId),
    assertCanManage: async (actor, courseId, permission) => {
      const course = await built.courseService.findCourseById(courseId);
      if (!course)
        throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
      await assertCanManageCourse(database, actor, course, permission);
      // A part sold on its own is a hidden course: as a course it would skip
      // the money proof and the rules that protect who bought it.
      if (await isPartSoldAlone(database, courseId))
        throw new AppError(
          409,
          "PART_SOLD_ALONE",
          "This is a part of a course sold on its own. Change it with edit_partial_offer on its course.",
        );
      // A course's creator passes the course check whatever their role, so
      // the permission is also checked platform-wide, as the editors' routes do.
      await assertAllowed(actor, permission);
    },
    // The lock's transaction holds one pool connection while the work takes
    // others (the quiz services open their own transactions and read through
    // the pool, so they cannot run inside it). Saves queue here first, so
    // that enough of them at once cannot empty the pool and stall each other;
    // the advisory lock is for other processes.
    oneSaveAtATime: (lessonId, work) => {
      const run = lastSave.then(() =>
        database.transaction().execute(async (trx) => {
          await sql`select pg_advisory_xact_lock(hashtext(${`veo-ai-quiz-save:${lessonId}`}))`.execute(
            trx,
          );
          return await work();
        }),
      );
      // A failed save must not stop the next one.
      lastSave = run.catch(() => undefined);
      return run;
    },
  };
  // A new object of read methods only: the service objects behind them also write.
  const { courseService } = built;
  const readServices: ReadToolServices = {
    courseService: {
      findCourseById: courseService.findCourseById.bind(courseService),
      getCourseContent: courseService.getCourseContent.bind(courseService),
      getLessonDescription:
        courseService.getLessonDescription.bind(courseService),
      listMyCourses: courseService.listMyCourses.bind(courseService),
      findLessonById: courseService.findLessonById.bind(courseService),
    },
    lessonFlags: services.lessonFlags,
    livePrompts: services.livePrompts,
    assertCanManage: services.assertCanManage,
    lessonQuizId: services.lessonQuizId,
    readAs: services.readAs,
    deletedPart: services.deletedPart,
    fileName: services.fileName,
    openImports: services.openImports,
    justSent: services.justSent,
    storedFiles: services.storedFiles,
    refundedSoFar: services.refundedSoFar,
    supportTicket: services.supportTicket,
    writtenByStaff: services.writtenByStaff,
    runEstimate: services.runEstimate,
    learner: services.learner,
    learnersAmong: services.learnersAmong,
    assertShownWhole: services.assertShownWhole,
  };
  return {
    assertAllowed,
    allowedJobs,
    tools: VEO_AI_TOOLS,
    services,
    readServices,
    claimCall: (row, now) => claimCall(database, row, now),
    finishCall: (id, outcome, touched) =>
      finishCall(database, id, outcome, touched),
    assertCanManage: services.assertCanManage,
    createPending: pendingActions.create,
    codesFor: (staffId, learnerIds) => codesFor(database, staffId, learnerIds),
    codesOfUsernames: async (staffId, usernames) => {
      const found = await learnersAmong(database, { usernames });
      const codes = await codesFor(
        database,
        staffId,
        found.map((one) => one.id),
      );
      return new Map(found.map((one) => [one.username, codes.get(one.id)!]));
    },
  };
}
