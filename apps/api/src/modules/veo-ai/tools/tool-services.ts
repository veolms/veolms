import type { Permission } from "@veolms/contracts";
import type { MessageAt } from "./staff-messages.repository.ts";
import type { SupportTicketNow } from "./support-ticket.repository.ts";
import type { AssignmentService } from "../../quizzes/assignments/assignment.service.ts";
import type { AuthoringService as QuizAuthoringService } from "../../quizzes/authoring/authoring.service.ts";
import type { CodingAuthoringService } from "../../coding-practice/authoring/authoring.service.ts";
import type { QuestionJobsService } from "../../question-ai/question-jobs.service.ts";
import type { CourseService } from "../../courses/course/course.service.ts";
import type { PendingActionService } from "../confirm/pending-actions.service.ts";
import type { ConfusionService } from "../confusion/confusion.service.ts";
import type { LectureContextDeps } from "../context/lecture-context.ts";
import type { ActAs, AppReader } from "../actions/act-as.ts";
import type { TranscriptLine } from "../context/transcript.ts";
import type { KeptDraft } from "../drafts/drafts.repository.ts";
import type { Learner } from "./learner-codes.repository.ts";
import type { CourseReads } from "./course-reads.ts";
import type { ToolActor } from "./registry.ts";

/** What lessons already have, as sets of lesson ids. */
export interface LessonFlags {
  subtitles: Set<string>;
  notes: Set<string>;
  quizzes: Set<string>;
  labs: Set<string>;
}

/** How long an upload address can be used: five minutes, and one to spare for
 * a file that was on its way. */
export const UPLOAD_ADDRESS_MINUTES = 6;

/** The services the VeoAI tools use: the ones the editors already use. */
export interface ToolServices extends LectureContextDeps {
  courseService: LectureContextDeps["courseService"] &
    Pick<CourseService, "listMyCourses" | "findLessonById">;
  confusion: Pick<ConfusionService, "summaryFor" | "storedFor">;
  quizAuthoring: Pick<
    QuizAuthoringService,
    "createQuizWithQuestions" | "publish" | "addQuestion"
  >;
  quizAssignments: Pick<AssignmentService, "assign">;
  codingAuthoring: Pick<CodingAuthoringService, "createExercise">;
  lessonFlags: (lessonIds: readonly string[]) => Promise<LessonFlags>;
  /**
   * Prompts the lecture's quiz already has: what learners meet now and its
   * newest version, published or not (where a save writes).
   */
  livePrompts: (courseId: string, lessonId: string) => Promise<string[]>;
  /** 404 when the course does not exist, 403 when the actor may not manage it. */
  assertCanManage: (
    actor: { id: string; roles: readonly string[] },
    courseId: string,
    permission: Permission,
  ) => Promise<void>;
  /** Our own API as the person: how every action changes something. */
  actAs: ActAs;
  /** The same, for looking only. */
  readAs: (actor: ToolActor) => AppReader;
  /** A deleted part of this course, and whether learners saw it; 404. */
  deletedPart: (
    courseId: string,
    kind: "section" | "lesson" | "resource",
    id: string,
  ) => Promise<{ title: string; shown: boolean }>;
  /** A file's name, if this person sent it or this course uses it. */
  fileName: (
    courseId: string,
    mediaId: string,
    userId: string,
  ) => Promise<string | undefined>;
  /** Lessons of this course a YouTube video is on its way into. */
  openImports: (courseId: string) => Promise<string[]>;
  /** The names of those files that the person's AI app may still replace. */
  justSent: (mediaIds: readonly string[], userId: string) => Promise<string[]>;
  /** A support ticket and its messages, without marking it read. */
  supportTicket: (ticketId: string) => Promise<SupportTicketNow | null>;
  /** What went back of the money an order was paid with, in paise; a refund
   * on its way counts, a second payment sent back does not. */
  refundedSoFar: (orderId: string) => Promise<number>;
  /** Size and mark of each of these files that lies in our own storage. */
  storedFiles: (mediaIds: readonly string[]) => Promise<Record<string, string>>;
  /** The learner behind this staff person's code; 404 for anyone else's. */
  learner: (staffId: string, code: string) => Promise<Learner>;
  /** Accounts this could be the whole email, phone or username of. */
  usernamesLike: (term: string) => Promise<string[]>;
  idsOfUsernames: (
    usernames: readonly string[],
  ) => Promise<Map<string, string>>;
  /** Those of these accounts that are learners, helper accounts too. */
  learnersAmong: (ids: readonly string[]) => Promise<Set<string>>;
  /** Those of these chat messages that staff wrote themselves, by
   * `messageKey`. */
  writtenByStaff: (messages: readonly MessageAt[]) => Promise<Set<string>>;
  /** 409 when an AI app reads this text with something hidden: what it sends
   * back must not replace it. */
  assertShownWhole: (text: string | null | undefined) => Promise<void>;
  /** What an AI run for a whole course would write and cost. */
  runEstimate: QuestionJobsService["estimate"];
  /** For the `courses_read` door: the editors' services, reads only. */
  reads: CourseReads;
  /** The person's requests that wait for their Confirm. */
  pendingActions: Pick<PendingActionService, "get" | "listOpen">;
  /** The staff person's own name, and what an AI app may use for them. */
  staffCard: (actor: ToolActor) => Promise<{
    staffName: string;
    doors: { door: string; actions: string[] }[];
  }>;
  /** What the lecture's video says, line by line; empty without subtitles. */
  transcript: (courseId: string, lessonId: string) => Promise<TranscriptLine[]>;
  /** Keeps where a saved draft came from; the row's id. */
  keepDraft: (actor: ToolActor, draft: KeptDraft) => Promise<string>;
  dropDraft: (id: string) => Promise<void>;
  /** The quiz attached to the lecture, if any. */
  lessonQuizId: (courseId: string, lessonId: string) => Promise<string | null>;
  /** Runs `work` while no other save on this lecture runs (two saves take turns). */
  oneSaveAtATime: <T>(lessonId: string, work: () => Promise<T>) => Promise<T>;
}

/**
 * What a confirm job gets: reads only. Picked, not omitted, so a service
 * added later is not handed to confirm jobs by default. Left out: the
 * database handle, storage, the quiz services (they write) and the
 * confusion summary (it may build and store one).
 */
export type ReadToolServices = Pick<
  ToolServices,
  | "lessonFlags"
  | "livePrompts"
  | "assertCanManage"
  | "lessonQuizId"
  | "readAs"
  | "deletedPart"
  | "fileName"
  | "openImports"
  | "justSent"
  | "storedFiles"
  | "refundedSoFar"
  | "supportTicket"
  | "runEstimate"
  | "learner"
  | "learnersAmong"
  | "writtenByStaff"
  | "assertShownWhole"
> & {
  courseService: Pick<
    ToolServices["courseService"],
    | "findCourseById"
    | "getCourseContent"
    | "getLessonDescription"
    | "listMyCourses"
    | "findLessonById"
  >;
};
