import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import type {
  StudentDeletionPreview,
  StudentDetailResponse,
  StudentListParams,
  StudentListResponse,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { studentKeys } from "./students.keys";
import { studentsService } from "./students.service";

/**
 * Infinite-scrolling query for academy students.
 * Uses cursor-based pagination with a default of 50 lean items per page.
 */
export function useStudents(
  filter?: Omit<StudentListParams, "cursor">,
  options?: { enabled?: boolean },
) {
  const limit = filter?.limit ?? 50;

  return useInfiniteQuery<StudentListResponse, ApiError>({
    queryKey: studentKeys.list(filter),
    queryFn: ({ pageParam, signal }) =>
      studentsService.listStudents(
        {
          ...filter,
          cursor: pageParam as string | undefined,
          limit,
        },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
  });
}

/**
 * Query for retrieving comprehensive details for a single student.
 */
export function useStudent(
  username: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery<StudentDetailResponse, ApiError>({
    queryKey: username
      ? studentKeys.detail(username)
      : (["students", "detail", null] as const),
    queryFn: () => studentsService.getStudentByUsername(username!),
    enabled: Boolean(username) && (options?.enabled ?? true),
    staleTime: 60 * 1000,
  });
}

/** What deleting the student for good would erase; asked anew each time. */
export function useStudentDeletion(username: string) {
  return useQuery<StudentDeletionPreview, ApiError>({
    queryKey: studentKeys.deletion(username),
    queryFn: () => studentsService.getStudentDeletion(username),
    staleTime: 0,
    gcTime: 0,
  });
}
