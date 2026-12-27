import type { FastifyReply, FastifyRequest } from "fastify";
import type {
  CreateCourseSectionRequest,
  UpdateCourseSectionRequest,
  ReorderSectionsRequest,
  CreateCourseLessonRequest,
  UpdateCourseLessonRequest,
  ReorderLessonsRequest,
  CreateLessonResourceRequest,
  LessonContentKind,
  SetLessonContentRequest,
} from "@veolms/contracts";
import type { CurriculumService } from "./curriculum.service.ts";

export function createCurriculumController({
  service,
}: {
  service: CurriculumService;
}) {
  // --- Sections ---

  async function createCourseSection(
    request: FastifyRequest<{
      Params: { id: string };
      Body: CreateCourseSectionRequest;
    }>,
    reply: FastifyReply,
  ) {
    const { id } = request.params;
    const creatorId = request.user!.id;
    const { title } = request.body;

    const section = await service.createCourseSection(
      id,
      creatorId,
      title,
      request.user?.roles,
    );
    reply.code(201);
    return section;
  }

  async function updateCourseSection(
    request: FastifyRequest<{
      Params: { id: string; sectionId: string };
      Body: UpdateCourseSectionRequest;
    }>,
  ) {
    const { id, sectionId } = request.params;
    const creatorId = request.user!.id;
    const { title } = request.body;

    return await service.updateCourseSection(
      id,
      sectionId,
      creatorId,
      title,
      request.user?.roles,
    );
  }

  async function restoreCourseSection(
    request: FastifyRequest<{ Params: { id: string; sectionId: string } }>,
  ) {
    const { id, sectionId } = request.params;
    return await service.restoreCourseSection(
      id,
      sectionId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function deleteCourseSection(
    request: FastifyRequest<{ Params: { id: string; sectionId: string } }>,
  ) {
    const { id, sectionId } = request.params;
    const creatorId = request.user!.id;

    return await service.deleteCourseSection(
      id,
      sectionId,
      creatorId,
      request.user?.roles,
    );
  }

  async function reorderCourseSections(
    request: FastifyRequest<{
      Params: { id: string };
      Body: ReorderSectionsRequest;
    }>,
  ) {
    const { id } = request.params;
    const creatorId = request.user!.id;
    const { orderedSectionIds, version } = request.body;

    return await service.reorderCourseSections(
      id,
      creatorId,
      orderedSectionIds,
      version,
      request.user?.roles,
    );
  }

  // --- Lessons ---

  async function createCourseLesson(
    request: FastifyRequest<{
      Params: { id: string; sectionId: string };
      Body: CreateCourseLessonRequest;
    }>,
    reply: FastifyReply,
  ) {
    const { id, sectionId } = request.params;
    const creatorId = request.user!.id;

    const lesson = await service.createCourseLesson(
      id,
      sectionId,
      creatorId,
      request.body,
      request.user?.roles,
    );
    reply.code(201);
    return lesson;
  }

  async function updateCourseLesson(
    request: FastifyRequest<{
      Params: { id: string; lessonId: string };
      Body: UpdateCourseLessonRequest;
    }>,
    reply: FastifyReply,
  ) {
    const { id, lessonId } = request.params;
    const creatorId = request.user!.id;

    const result = await service.updateCourseLesson(
      id,
      lessonId,
      creatorId,
      request.body,
      request.log,
      request.user?.roles,
    );

    // 202 tells the editor the new video still has to be processed.
    if (result.accepted) reply.code(202);
    return { success: true, detailsVersion: result.detailsVersion };
  }

  async function deleteCourseLesson(
    request: FastifyRequest<{ Params: { id: string; lessonId: string } }>,
  ) {
    const { id, lessonId } = request.params;
    const creatorId = request.user!.id;

    return await service.deleteCourseLesson(
      id,
      lessonId,
      creatorId,
      request.user?.roles,
    );
  }

  async function restoreCourseLesson(
    request: FastifyRequest<{ Params: { id: string; lessonId: string } }>,
  ) {
    const { id, lessonId } = request.params;
    return await service.restoreCourseLesson(
      id,
      lessonId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function reorderSectionLessons(
    request: FastifyRequest<{
      Params: { id: string; sectionId: string };
      Body: ReorderLessonsRequest;
    }>,
  ) {
    const { id, sectionId } = request.params;
    const creatorId = request.user!.id;
    const { orderedLessonIds, version } = request.body;

    return await service.reorderSectionLessons(
      id,
      sectionId,
      creatorId,
      orderedLessonIds,
      version,
      request.user?.roles,
    );
  }

  // --- Lesson Resources ---

  async function addLessonResource(
    request: FastifyRequest<{
      Params: { id: string; lessonId: string };
      Body: CreateLessonResourceRequest;
    }>,
    reply: FastifyReply,
  ) {
    const { id, lessonId } = request.params;
    const creatorId = request.user!.id;

    const resource = await service.addLessonResource(
      id,
      lessonId,
      creatorId,
      request.body,
      request.user?.roles,
    );
    reply.code(201);
    return resource;
  }

  async function restoreLessonResource(
    request: FastifyRequest<{ Params: { id: string; resourceId: string } }>,
  ) {
    const { id, resourceId } = request.params;
    return await service.restoreLessonResource(
      id,
      resourceId,
      request.user!.id,
      request.user?.roles,
    );
  }

  async function removeLessonResource(
    request: FastifyRequest<{ Params: { id: string; resourceId: string } }>,
  ) {
    const { id, resourceId } = request.params;
    const creatorId = request.user!.id;

    return await service.removeLessonResource(
      id,
      resourceId,
      creatorId,
      request.user?.roles,
    );
  }

  async function setLessonContent(
    request: FastifyRequest<{
      Params: { id: string; lessonId: string; contentType: LessonContentKind };
      Body: SetLessonContentRequest;
    }>,
    reply: FastifyReply,
  ) {
    const { id, lessonId, contentType } = request.params;
    const { accepted, ...contents } = await service.setLessonContent(
      id,
      lessonId,
      contentType,
      request.body,
      request.user!.id,
      request.log,
      request.user?.roles,
    );
    // 202 tells the editor a new video still has to be processed.
    if (accepted) reply.code(202);
    return contents;
  }

  async function clearLessonContent(
    request: FastifyRequest<{
      Params: { id: string; lessonId: string; contentType: LessonContentKind };
    }>,
  ) {
    const { id, lessonId, contentType } = request.params;
    const { accepted: _accepted, ...contents } = await service.setLessonContent(
      id,
      lessonId,
      contentType,
      contentType === "document"
        ? { mediaId: null, body: null }
        : { mediaId: null },
      request.user!.id,
      request.log,
      request.user?.roles,
    );
    return contents;
  }

  async function getLessonContentLink(
    request: FastifyRequest<{
      Params: { id: string; lessonId: string; contentType: LessonContentKind };
    }>,
    reply: FastifyReply,
  ) {
    const { id, lessonId, contentType } = request.params;
    // The address is a secret for a while: never cached.
    reply.header("Cache-Control", "private, no-store");
    return await service.getLessonContentLink(
      id,
      lessonId,
      contentType,
      request.user!.id,
      request.user?.roles,
    );
  }

  return {
    getLessonContentLink,
    setLessonContent,
    clearLessonContent,
    createCourseSection,
    updateCourseSection,
    deleteCourseSection,
    restoreCourseSection,
    reorderCourseSections,
    createCourseLesson,
    updateCourseLesson,
    deleteCourseLesson,
    restoreCourseLesson,
    reorderSectionLessons,
    addLessonResource,
    removeLessonResource,
    restoreLessonResource,
  };
}

export type CurriculumController = ReturnType<
  typeof createCurriculumController
>;
