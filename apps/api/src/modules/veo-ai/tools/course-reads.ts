import type { FastifyBaseLogger } from "fastify";
import { config } from "../../../config.ts";
import type { RoutePluginOptions } from "../../../lib/route-plugin.ts";
import { createCourseBinService } from "../../courses/bin/bin.service.ts";
import { createCategoryService } from "../../courses/category/category.service.ts";
import { createConfigurationService } from "../../courses/configuration/configuration.service.ts";
import { createCourseService } from "../../courses/course/course.service.ts";
import { createCurriculumService } from "../../courses/curriculum/curriculum.service.ts";
import { createForensicWatermarkService } from "../../courses/forensic-watermark/forensic-watermark.service.ts";
import { createIncludeOptionsService } from "../../courses/include-options/include-options.service.ts";
import { createLifecycleService } from "../../courses/lifecycle/lifecycle.service.ts";
import { createLinksService as createLinkedCoursesService } from "../../courses/links/links.service.ts";
import { createLessonNotesService } from "../../courses/notes/lesson-notes.service.ts";
import { createPartialAccessService } from "../../courses/partial-access/partial-access.service.ts";
import { createThingUsesService } from "../../courses/uses/uses.service.ts";
import { getHeroVideoReadyWatch } from "../../home/home-hero-video-ready.ts";
import { createHomeHeroVideoService } from "../../home/home-hero-video.service.ts";
import { createHomePageService } from "../../home/home-page.service.ts";
import {
  createAttachmentsRepository,
  createThreadsRepository,
  createThreadsService,
} from "../../learning/discussions/index.ts";
import { createLinksService as createShortLinksService } from "../../links/links.service.ts";
import { createMediaService } from "../../media/index.ts";
import { loadNoteQuiz } from "../../quizzes/index.ts";
import { createYoutubeImportService } from "../../media/youtube-import/youtube-import.service.ts";
import { getYoutubeImportTools } from "../../media/youtube-import/youtube-import.tools.ts";

type Reads<Service, Method extends keyof Service> = Pick<Service, Method>;

/** What the `courses_read` jobs call: the editors' services, reads only. */
export interface CourseReads {
  courses: Reads<
    ReturnType<typeof createCourseService>,
    "getCourseEditorData" | "listPublishedCourses" | "getCourseOverviewData"
  >;
  lifecycle: Reads<
    ReturnType<typeof createLifecycleService>,
    "validateCourse" | "previewCourseDraft"
  >;
  uses: Reads<ReturnType<typeof createThingUsesService>, "getThingUses">;
  notes: Reads<
    ReturnType<typeof createLessonNotesService>,
    "getDraft" | "linkOptions" | "links" | "findPublishedNote"
  >;
  curriculum: Reads<
    ReturnType<typeof createCurriculumService>,
    "getLessonContentLink" | "listLessonContents"
  >;
  /** A quiz inside published notes; no answers. */
  noteQuizzes: { load: (quizId: string) => ReturnType<typeof loadNoteQuiz> };
  home: Reads<
    ReturnType<typeof createHomePageService>,
    "getGuestPage" | "getFestive"
  >;
  configuration: Reads<
    ReturnType<typeof createConfigurationService>,
    | "findSettingsByCourseId"
    | "findAccessRuleByCourseId"
    | "findPricingByCourseId"
  >;
  watermark: Reads<
    ReturnType<typeof createForensicWatermarkService>,
    "getForensicWatermark"
  >;
  partialAccess: Reads<
    ReturnType<typeof createPartialAccessService>,
    "listPartialAccess"
  >;
  linkedCourses: Reads<
    ReturnType<typeof createLinkedCoursesService>,
    "listLinkedCourses"
  >;
  includeOptions: Reads<
    ReturnType<typeof createIncludeOptionsService>,
    "listOptions"
  >;
  categories: Reads<ReturnType<typeof createCategoryService>, "listCategories">;
  media: Reads<
    ReturnType<typeof createMediaService>,
    "getVideoJobProgress" | "getMediaSource" | "getMultipartUploadStatus"
  >;
  youtubeImports: Reads<
    ReturnType<typeof createYoutubeImportService>,
    "findLessonImport"
  >;
  /** Absent where the site has no pages built ahead of time. */
  staticPages?: Pick<
    NonNullable<RoutePluginOptions["services"]["courseStaticPages"]>,
    "getStatus"
  >;
  bin: Reads<ReturnType<typeof createCourseBinService>, "listDeletedCourses">;
  shortLinks: Reads<
    ReturnType<typeof createShortLinksService>,
    "list" | "check"
  >;
}

/** Built as each area's own routes build them. */
export function createCourseReads(
  { database, services }: RoutePluginOptions,
  logger: FastifyBaseLogger,
): CourseReads {
  const courses = createCourseService({ database, services });
  const curriculum = createCurriculumService({ database, services });
  const media = createMediaService({ database, services });
  return {
    courses,
    curriculum,
    media,
    noteQuizzes: { load: (quizId) => loadNoteQuiz(database, quizId, quizId) },
    lifecycle: createLifecycleService({ database, services }),
    uses: createThingUsesService({ database }),
    notes: createLessonNotesService({
      database,
      services,
      lessons: curriculum,
    }),
    home: createHomePageService({
      database,
      courseService: courses,
      threadsService: createThreadsService(
        createThreadsRepository(),
        createAttachmentsRepository(),
      ),
      heroVideoService: createHomeHeroVideoService({
        database,
        mediaService: media,
        storage: services.storage,
      }),
      staticPages: services.courseStaticPages,
      heroVideoReadyWatch: getHeroVideoReadyWatch({
        database,
        onReady: () => services.courseStaticPages?.requestHomePageRefresh(),
        logger,
      }),
    }),
    configuration: createConfigurationService({ database }),
    watermark: createForensicWatermarkService({
      database,
      config: services.config,
    }),
    partialAccess: createPartialAccessService({ database }),
    linkedCourses: createLinkedCoursesService({ database }),
    includeOptions: createIncludeOptionsService({ database }),
    categories: createCategoryService({ database }),
    youtubeImports: createYoutubeImportService({
      database,
      services,
      tools: getYoutubeImportTools(services.config, logger),
    }),
    staticPages: services.courseStaticPages,
    bin: createCourseBinService({ database, storage: services.storage }),
    shortLinks: createShortLinksService({ database, config, logger }),
  };
}
