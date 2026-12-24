import {
  coursesAccessAndPriceInputSchema,
  coursesAccessAndPriceOutputSchema,
  coursesBinInputSchema,
  coursesBinOutputSchema,
  coursesCategoriesInputSchema,
  coursesCategoriesOutputSchema,
  coursesIncludeOptionsInputSchema,
  coursesIncludeOptionsOutputSchema,
  coursesMediaStatusInputSchema,
  coursesMediaStatusOutputSchema,
  coursesSettingsInputSchema,
  coursesSettingsOutputSchema,
  coursesShortLinksInputSchema,
  coursesShortLinksOutputSchema,
  coursesStaticPageStatusInputSchema,
  coursesStaticPageStatusOutputSchema,
  coursesUploadStatusInputSchema,
  coursesUploadStatusOutputSchema,
} from "@veolms/contracts";
import {
  presentAccessRule,
  presentPricing,
  presentSettings,
} from "../../courses/shared/courses.presenters.ts";
import { COURSES_READ, EXAMPLE_ID, orNull } from "./course-read.tools.ts";
import { requireLesson } from "./lecture.tools.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

const ofCourse = { courseId: EXAMPLE_ID };

export const coursesSettings = defineTool({
  ...COURSES_READ,
  name: "courses_settings",
  action: "settings",
  help: {
    does: "A course's switches: comments, notes, downloads, certificate, quizzes, video watermark.",
    example: ofCourse,
  },
  ownership: { by: "registry" },
  input: coursesSettingsInputSchema,
  output: coursesSettingsOutputSchema,
  permission: "course.details.update",
  courseOf: (input) => input.courseId,
  run: async ({ reads }: ToolServices, actor, { courseId }) => {
    const [settings, watermark] = await Promise.all([
      reads.configuration.findSettingsByCourseId(courseId),
      reads.watermark.getForensicWatermark(courseId, actor),
    ]);
    return { settings: settings ? presentSettings(settings) : null, watermark };
  },
});

export const coursesAccessAndPrice = defineTool({
  ...COURSES_READ,
  name: "courses_access_and_price",
  action: "access_and_price",
  help: {
    does: "Who may open a course and for how long, its price, the parts sold alone and the courses it brings.",
    example: ofCourse,
  },
  ownership: { by: "registry" },
  input: coursesAccessAndPriceInputSchema,
  output: coursesAccessAndPriceOutputSchema,
  permission: "course.pricing.update",
  courseOf: (input) => input.courseId,
  run: async (services: ToolServices, actor, { courseId }) => {
    // The access rules are behind their own right in the editor.
    await services.assertCanManage(actor, courseId, "course.details.update");
    const { reads } = services;
    const [rule, pricing, parts, linkedCourses] = await Promise.all([
      reads.configuration.findAccessRuleByCourseId(courseId),
      reads.configuration.findPricingByCourseId(courseId),
      reads.partialAccess.listPartialAccess(courseId, actor),
      reads.linkedCourses.listLinkedCourses(courseId, actor),
    ]);
    return {
      accessRules: rule ? presentAccessRule(rule) : null,
      pricing: pricing ? presentPricing(pricing) : null,
      parts: parts.items,
      linkedCourses,
    };
  },
});

export const coursesIncludeOptions = defineTool({
  ...COURSES_READ,
  name: "courses_include_options",
  action: "include_options",
  help: {
    does: 'The person\'s own ready-made lines for "This course includes".',
    example: {},
  },
  ownership: { by: "job", where: "lists the person's own options" },
  input: coursesIncludeOptionsInputSchema,
  output: coursesIncludeOptionsOutputSchema,
  permission: "course.create",
  courseOf: () => null,
  run: async ({ reads }: ToolServices, actor) => ({
    options: (await reads.includeOptions.listOptions(actor.id)).map(
      (option) => ({ id: option.id, label: option.text }),
    ),
  }),
});

export const coursesCategories = defineTool({
  ...COURSES_READ,
  name: "courses_categories",
  action: "categories",
  help: { does: "The academy's course categories, with ids.", example: {} },
  ownership: { by: "none", why: "the public category list" },
  input: coursesCategoriesInputSchema,
  output: coursesCategoriesOutputSchema,
  permission: "course.read",
  courseOf: () => null,
  run: async ({ reads }: ToolServices) => ({
    categories: (await reads.categories.listCategories()).map((category) => ({
      id: category.id,
      categoryName: category.name,
    })),
  }),
});

export const coursesMediaStatus = defineTool({
  ...COURSES_READ,
  name: "courses_media_status",
  action: "media_status",
  help: {
    does: "How far a video's processing is (give mediaId), or a lesson's YouTube import (give courseId and lessonId).",
    example: { mediaId: EXAMPLE_ID },
  },
  ownership: {
    by: "job",
    where:
      "the registry checks a named course; media.service checks who owns a file",
  },
  input: coursesMediaStatusInputSchema,
  output: coursesMediaStatusOutputSchema,
  permission: "course.curriculum.update",
  courseOf: (input) => input.courseId ?? null,
  touches: (_input, output) => (output.mediaId ? [output.mediaId] : []),
  run: async (services: ToolServices, actor, input) => {
    const { mediaId, courseId, lessonId } = input;
    const { media, youtubeImports } = services.reads;
    if (courseId && lessonId) {
      await services.assertCanManage(
        actor,
        courseId,
        "lesson.video.import_youtube",
      );
      await requireLesson(services, courseId, lessonId);
      const found = await youtubeImports.findLessonImport(
        { courseId, lessonId },
        { id: actor.id, roles: [...actor.roles] },
      );
      return {
        mediaId: found.import?.mediaId ?? null,
        status: null,
        percent: null,
        sourceUrl: null,
        importStatus: found.import?.status ?? null,
      };
    }
    // The input schema lets nothing else through.
    const file = mediaId!;
    const [progress, from] = await Promise.all([
      orNull(
        ["JOB_NOT_FOUND"],
        media.getVideoJobProgress(file, actor.id, actor.roles),
      ),
      media.getMediaSource(file, actor.id, actor.roles),
    ]);
    return {
      mediaId: file,
      status: progress?.status ?? null,
      percent: progress?.progressPercent ?? null,
      sourceUrl: from.source?.url ?? null,
      importStatus: null,
    };
  },
});

export const coursesUploadStatus = defineTool({
  ...COURSES_READ,
  name: "courses_upload_status",
  action: "upload_status",
  help: {
    does: "How many parts of a large upload have arrived.",
    example: { mediaId: EXAMPLE_ID },
  },
  ownership: { by: "service", where: "media.service.ts:findMultipartUpload" },
  input: coursesUploadStatusInputSchema,
  output: coursesUploadStatusOutputSchema,
  permission: "course.curriculum.update",
  courseOf: () => null,
  touches: (input) => [input.mediaId],
  run: async ({ reads }: ToolServices, actor, { mediaId }) => {
    const upload = await reads.media.getMultipartUploadStatus(
      mediaId,
      actor.id,
      actor.roles,
    );
    return { ...upload, uploadedCount: upload.uploadedParts.length };
  },
});

export const coursesStaticPageStatus = defineTool({
  ...COURSES_READ,
  name: "courses_static_page_status",
  action: "static_page_status",
  help: {
    does: "Whether a course's public page has been rebuilt after a change.",
    example: ofCourse,
  },
  ownership: { by: "registry" },
  input: coursesStaticPageStatusInputSchema,
  output: coursesStaticPageStatusOutputSchema,
  permission: "course.details.update",
  courseOf: (input) => input.courseId,
  run: async ({ reads }: ToolServices, _actor, { courseId }) =>
    reads.staticPages?.getStatus(courseId) ?? {
      status: "idle" as const,
      message: null,
      updatedAt: null,
    },
});

export const coursesBin = defineTool({
  ...COURSES_READ,
  name: "courses_bin",
  action: "bin",
  help: {
    does: "Deleted courses that can still be restored, 50 at a time.",
    example: {},
  },
  ownership: { by: "none", why: "only a role that reaches every course" },
  input: coursesBinInputSchema,
  output: coursesBinOutputSchema,
  permission: "course.restore",
  platformWide: true,
  courseOf: () => null,
  run: async ({ reads }: ToolServices, _actor, { cursor }) =>
    await reads.bin.listDeletedCourses(50, cursor),
});

export const coursesShortLinks = defineTool({
  ...COURSES_READ,
  name: "courses_short_links",
  action: "short_links",
  help: {
    does: "The site's short links, or whether one path is free (give check).",
    example: { check: "/nodejs" },
  },
  ownership: { by: "none", why: "only a role that reaches every course" },
  input: coursesShortLinksInputSchema,
  output: coursesShortLinksOutputSchema,
  permission: "link.manage",
  platformWide: true,
  courseOf: () => null,
  run: async ({ reads }: ToolServices, _actor, { check }) => {
    if (check)
      return { links: null, check: await reads.shortLinks.check(check) };
    const links = await reads.shortLinks.list();
    return {
      links: links.map((link) => ({
        ...link,
        createdByStaffName: link.createdBy?.name ?? null,
      })),
      check: null,
    };
  },
});
