import {
  coursesCatalogueInputSchema,
  coursesCatalogueOutputSchema,
  coursesCheckBeforePublishInputSchema,
  coursesCheckBeforePublishOutputSchema,
  coursesContentLinkInputSchema,
  coursesContentLinkOutputSchema,
  coursesHomePreviewInputSchema,
  coursesHomePreviewOutputSchema,
  coursesLessonContentInputSchema,
  coursesLessonContentOutputSchema,
  coursesNotesDraftInputSchema,
  coursesNotesDraftOutputSchema,
  coursesNotesLinkOptionsInputSchema,
  coursesNotesLinkOptionsOutputSchema,
  coursesOpenInputSchema,
  coursesOpenOutputSchema,
  coursesPublicPageInputSchema,
  coursesPublicPageOutputSchema,
  coursesUsesInputSchema,
  thingUsesSchema,
  type LessonNoteDoc,
} from "@veolms/contracts";
import { noteLinkRefs, notePlainText } from "@veolms/lesson-notes";
import { AppError } from "../../../lib/errors.ts";
import { requireLesson } from "./lecture.tools.ts";
import type { CourseReads } from "./course-reads.ts";
import { defineTool, type ToolActor } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

export const EXAMPLE_ID = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const ofCourse = { courseId: EXAMPLE_ID };
const ofLesson = { courseId: EXAMPLE_ID, lessonId: EXAMPLE_ID };

/** Every job here: a read behind `courses_read`, answered as data. */
export const COURSES_READ = {
  kind: "read",
  untrusted: true,
  door: "courses_read",
} as const;
/** On one course the registry checks. */
const onCourse = {
  ...COURSES_READ,
  ownership: { by: "registry" },
  courseOf: (input: { courseId: string }) => input.courseId,
} as const;

/** The answer, or null when it is refused with one of these codes. */
export async function orNull<T>(
  codes: readonly string[],
  answer: Promise<T>,
): Promise<T | null> {
  try {
    return await answer;
  } catch (error) {
    if (error instanceof AppError && codes.includes(error.code)) return null;
    throw error;
  }
}

const quizIdsIn = (doc: LessonNoteDoc) =>
  noteLinkRefs(doc).flatMap((ref) => (ref.kind === "quiz" ? ref.id : []));

type EditorData = Awaited<
  ReturnType<CourseReads["courses"]["getCourseEditorData"]>
>;
/** The course as its editor has it, without people or picture addresses. */
const editorView = (data: EditorData) => ({
  course: data.course,
  sections: data.sections.map((section) => ({
    id: section.id,
    title: section.title,
    lessons: (section.lessons ?? []).map((lesson) => ({
      id: lesson.id,
      title: lesson.title,
      kind: lesson.contentType,
      isPublished: lesson.isPublished,
      isPreview: lesson.isPreview,
      durationSeconds: lesson.durationSeconds,
      hasNotes: lesson.hasNotes,
      resources: (lesson.resources ?? []).map((resource) => resource.title),
    })),
  })),
  accessRules: data.accessRules ?? null,
  pricing: data.pricing ?? null,
  settings: data.settings ?? null,
  includes: data.includes ?? [],
});

export const coursesOpen = defineTool({
  ...onCourse,
  name: "courses_open",
  action: "open",
  help: {
    does: "One course as its editor has it: texts, sections, lessons, access, price and settings.",
    example: ofCourse,
  },
  input: coursesOpenInputSchema,
  output: coursesOpenOutputSchema,
  permission: "course.read",
  run: async ({ reads }: ToolServices, actor, input) =>
    editorView(
      await reads.courses.getCourseEditorData(
        input.courseId,
        actor.id,
        actor.roles,
      ),
    ),
});

export const coursesPreview = defineTool({
  ...onCourse,
  name: "courses_preview",
  action: "preview",
  help: {
    does: "A course with its unpublished changes, for people who may preview it.",
    example: ofCourse,
  },
  input: coursesOpenInputSchema,
  output: coursesOpenOutputSchema,
  permission: "course.preview",
  run: async ({ reads }: ToolServices, actor, input) =>
    editorView(
      await reads.lifecycle.previewCourseDraft(
        input.courseId,
        actor.id,
        actor.roles,
      ),
    ),
});

export const coursesCatalogue = defineTool({
  ...COURSES_READ,
  name: "courses_catalogue",
  action: "catalogue",
  help: {
    does: "The published courses anyone can see, 50 at a time, with prices.",
    example: {},
  },
  ownership: { by: "none", why: "the public catalogue" },
  input: coursesCatalogueInputSchema,
  output: coursesCatalogueOutputSchema,
  permission: "course.read",
  courseOf: () => null,
  run: async ({ reads }: ToolServices, _actor, { cursor }) => {
    const page = await reads.courses.listPublishedCourses({
      limit: 50,
      cursor,
    });
    return {
      courses: page.courses.map(({ pricing, ...course }) => ({
        ...course,
        price: pricing.price,
        salePrice: pricing.salePrice,
        currency: pricing.currency,
      })),
      nextCursor: page.nextCursor ?? null,
    };
  },
});

export const coursesPublicPage = defineTool({
  ...onCourse,
  name: "courses_public_page",
  action: "public_page",
  help: {
    does: "A published course's page as a visitor sees it.",
    example: ofCourse,
  },
  input: coursesPublicPageInputSchema,
  output: coursesPublicPageOutputSchema,
  permission: "course.read",
  // Asked for as a visitor: a person's own view would show hidden lessons.
  run: async ({ reads }: ToolServices, _actor, input) => {
    const page = await reads.courses.getCourseOverviewData(input.courseId);
    return {
      ...page.course,
      pricing: page.pricing,
      includes: (page.includes ?? []).map((item) => item.text),
      sections: page.sections.map((section) => ({
        title: section.title,
        lessons: section.lessons ?? [],
      })),
    };
  },
});

export const coursesHomePreview = defineTool({
  ...COURSES_READ,
  name: "courses_home_preview",
  action: "home_preview",
  help: {
    does: "The public home page: its texts, the festive offer and the courses it lists.",
    example: {},
  },
  ownership: { by: "none", why: "the public home page" },
  input: coursesHomePreviewInputSchema,
  output: coursesHomePreviewOutputSchema,
  permission: "course.read",
  courseOf: () => null,
  run: async ({ reads }: ToolServices) => {
    const [page, festive] = await Promise.all([
      reads.home.getGuestPage(),
      reads.home.getFestive(),
    ]);
    return {
      hero: page.hero,
      festive,
      popularCourses: page.popularCourses,
      freeCourses: page.freeCourses,
    };
  },
});

export const coursesCheckBeforePublish = defineTool({
  ...onCourse,
  name: "courses_check_before_publish",
  action: "check_before_publish",
  help: {
    does: "Whether a course is ready to publish, and what is missing.",
    example: ofCourse,
  },
  input: coursesCheckBeforePublishInputSchema,
  output: coursesCheckBeforePublishOutputSchema,
  permission: "course.read",
  run: async ({ reads }: ToolServices, actor, input) => {
    const result = await reads.lifecycle.validateCourse(
      input.courseId,
      actor.id,
      actor.roles,
    );
    return { ready: result.canPublish, problems: result.errors };
  },
});

export const coursesUses = defineTool({
  ...onCourse,
  name: "courses_uses",
  action: "uses",
  help: {
    does: "Where a quiz, lab, section, lesson or question is used, as counts. Look before you change or remove it.",
    example: { ...ofCourse, kind: "lesson", id: EXAMPLE_ID },
  },
  input: coursesUsesInputSchema,
  output: thingUsesSchema,
  permission: "course.curriculum.update",
  run: async ({ reads }: ToolServices, actor, input) =>
    await reads.uses.getThingUses(
      input.courseId,
      input.kind,
      input.id,
      actor.id,
      actor.roles,
    ),
});

export const coursesLessonContent = defineTool({
  ...onCourse,
  name: "courses_lesson_content",
  action: "lesson_content",
  help: {
    does: "One lesson's description, published notes as text, and the quizzes inside the notes.",
    example: ofLesson,
  },
  input: coursesLessonContentInputSchema,
  output: coursesLessonContentOutputSchema,
  // Read as staff, not by the learner page's rules, which hide drafts and
  // paid lessons; so it takes the right to preview them.
  permission: "course.preview",
  run: async (services: ToolServices, _actor, { courseId, lessonId }) => {
    const lesson = await requireLesson(services, courseId, lessonId);
    const { curriculum, notes, noteQuizzes } = services.reads;
    const [contents, note] = await Promise.all([
      curriculum.listLessonContents([lessonId]),
      notes.findPublishedNote(lessonId),
    ]);
    // A reading written in the editor: its text is its document's.
    const reading =
      lesson.content_type === "document" && !lesson.content_media_id
        ? contents.find((item) => item.content_type === "document")?.body
        : null;
    const quizzes = await Promise.all(
      (note ? quizIdsIn(note.doc) : []).map((quizId) =>
        // One deleted or made a graded quiz since is left out.
        orNull(
          ["NOTE_QUIZ_NOT_FOUND", "NOTE_QUIZ_GRADED"],
          noteQuizzes.load(quizId),
        ),
      ),
    );
    return {
      title: lesson.title,
      kind: lesson.content_type,
      description: reading?.trim() ? reading : lesson.description,
      notes: note && notePlainText(note.doc),
      noteQuizzes: quizzes.flatMap((quiz) =>
        quiz
          ? {
              quizId: quiz.quizId,
              title: quiz.title,
              questions: quiz.questions.map((question) => ({
                prompt: question.prompt,
                options: question.options.map((option) => option.text),
              })),
            }
          : [],
      ),
      hasFile: lesson.content_media_id !== null,
    };
  },
});

/** The lesson's notes draft; null when it has none. */
export const draftOf = (
  { reads }: ToolServices,
  actor: ToolActor,
  input: { courseId: string; lessonId: string },
) =>
  orNull(
    ["NOTES_NOT_FOUND"],
    reads.notes.getDraft(input.courseId, input.lessonId, actor.id, actor.roles),
  );

export const coursesNotesDraft = defineTool({
  ...onCourse,
  name: "courses_notes_draft",
  action: "notes_draft",
  help: {
    does: "The notes a lesson's editor holds now, published or not, as text.",
    example: ofLesson,
  },
  input: coursesNotesDraftInputSchema,
  output: coursesNotesDraftOutputSchema,
  permission: "lesson.content.update",
  run: async (services: ToolServices, actor, input) => {
    await requireLesson(services, input.courseId, input.lessonId);
    const draft = await draftOf(services, actor, input);
    return {
      draft: draft && {
        content: notePlainText(draft.doc),
        status: draft.status,
        updatedAt: draft.updatedAt,
      },
    };
  },
});

export const coursesNotesLinkOptions = defineTool({
  ...onCourse,
  name: "courses_notes_link_options",
  action: "notes_link_options",
  help: {
    does: "The quizzes and labs a lesson's notes may link, and those its draft links now.",
    example: ofLesson,
  },
  input: coursesNotesLinkOptionsInputSchema,
  output: coursesNotesLinkOptionsOutputSchema,
  permission: "lesson.content.update",
  run: async (services: ToolServices, actor, input) => {
    const { courseId, lessonId } = input;
    await requireLesson(services, courseId, lessonId);
    const { notes } = services.reads;
    const [options, draft] = await Promise.all([
      notes.linkOptions(courseId, lessonId, actor.id, actor.roles),
      draftOf(services, actor, input),
    ]);
    const refs = draft ? noteLinkRefs(draft.doc) : [];
    const idsOf = (kind: "quiz" | "lab") =>
      refs.flatMap((ref) => (ref.kind === kind ? ref.id : []));
    const links = await notes.links(
      courseId,
      lessonId,
      { quizIds: idsOf("quiz"), assignmentIds: idsOf("lab") },
      actor.id,
      actor.roles,
    );
    const both = <Title extends string | null>(from: {
      quizzes: { quizId: string; title: Title }[];
      labs: { assignmentId: string; title: Title }[];
    }) => [
      ...from.quizzes.map(({ quizId, title }) => ({
        kind: "quiz" as const,
        id: quizId,
        title,
      })),
      ...from.labs.map(({ assignmentId, title }) => ({
        kind: "lab" as const,
        id: assignmentId,
        title,
      })),
    ];
    return { options: both(options), links: both(links) };
  },
});

export const coursesContentLink = defineTool({
  ...onCourse,
  name: "courses_content_link",
  action: "content_link",
  help: {
    does: "A link to a lesson's file that works for a short time. Not for playing its video.",
    example: { ...ofLesson, contentType: "document" },
  },
  input: coursesContentLinkInputSchema,
  output: coursesContentLinkOutputSchema,
  permission: "lesson.content.update",
  run: async (services: ToolServices, actor, input) => {
    await requireLesson(services, input.courseId, input.lessonId);
    return await services.reads.curriculum.getLessonContentLink(
      input.courseId,
      input.lessonId,
      input.contentType,
      actor.id,
      actor.roles,
    );
  },
});
