import type { FastifyRequest } from "fastify";
import type {
  AcademyEnrollmentListQuery,
  UnenrollCourseParams,
  UnenrollCourseResponse,
} from "@veolms/contracts";
import type { EnrollmentService } from "./enrollment.service.ts";

export function createEnrollmentController({
  service,
}: {
  service: EnrollmentService;
}) {
  async function listEnrolledCourses(request: FastifyRequest) {
    const userId = request.user!.id;
    const now = new Date();
    const [courses, endedCourses] = await Promise.all([
      service.listEnrolledCourses(userId, request.user!.roles, now),
      service.listEndedCourses(userId, now),
    ]);
    // Staff may change a period between the two reads: a course is in one list.
    const open = new Set(courses.map((course) => course.courseId));
    return {
      courses,
      endedCourses: endedCourses.filter((ended) => !open.has(ended.courseId)),
    };
  }

  async function listAcademyEnrollments(
    request: FastifyRequest<{ Querystring: AcademyEnrollmentListQuery }>,
  ) {
    const items = await service.listAcademyEnrollments(request.query.limit, {
      id: request.user!.id,
      roles: request.user!.roles,
    });
    return { items };
  }

  async function unenrollFromCourse(
    request: FastifyRequest<{ Params: UnenrollCourseParams }>,
  ): Promise<UnenrollCourseResponse> {
    const { courseId } = request.params;
    await service.unenrollFromCourse(
      {
        id: request.user!.id,
        roles: request.user!.roles,
        email: request.user!.email,
      },
      courseId,
    );
    return { courseId };
  }

  return { listEnrolledCourses, listAcademyEnrollments, unenrollFromCourse };
}
