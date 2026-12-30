import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  StudentContactUpdateRequest,
  StudentContactUpdateResponse,
  StudentCreateRequest,
  StudentCreateResponse,
  StudentDeactivateRequest,
  StudentDeleteRequest,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { enrollmentKeys } from "../enrollments/enrollments.keys";
import { studentKeys } from "./students.keys";
import { studentsService } from "./students.service";

/**
 * Staff add a student by name and email. Settles once the student screens
 * are fresh, so the list already holds the new student.
 */
export function useCreateStudent() {
  const queryClient = useQueryClient();

  return useMutation<StudentCreateResponse, ApiError, StudentCreateRequest>({
    mutationFn: (input) => studentsService.createStudent(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: enrollmentKeys.all });
      return queryClient.invalidateQueries({ queryKey: studentKeys.all });
    },
  });
}

/**
 * An admin changes a learner's email or phone number. Settles once the
 * student screens are fresh, so the details page already shows the new
 * values when the dialog closes.
 */
export function useUpdateStudentContact(username: string) {
  const queryClient = useQueryClient();

  return useMutation<
    StudentContactUpdateResponse,
    ApiError,
    StudentContactUpdateRequest
  >({
    mutationFn: (input) =>
      studentsService.updateStudentContact(username, input),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: studentKeys.all }),
  });
}

/** Closes a student's account. The student screens are fresh when it settles. */
export function useDeactivateStudent(username: string) {
  const queryClient = useQueryClient();

  return useMutation<void, ApiError, StudentDeactivateRequest>({
    mutationFn: (input) => studentsService.deactivateStudent(username, input),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: studentKeys.all }),
  });
}

export function useRestoreStudent(username: string) {
  const queryClient = useQueryClient();

  return useMutation<void, ApiError, void>({
    mutationFn: () => studentsService.restoreStudent(username),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: studentKeys.all }),
  });
}

/** Deletes a student for good. Their own page is never asked for again. */
export function useDeleteStudent(username: string) {
  const queryClient = useQueryClient();

  return useMutation<void, ApiError, StudentDeleteRequest>({
    mutationFn: (input) => studentsService.deleteStudent(username, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: studentKeys.lists() });
      // Asked again only if someone goes back to it.
      void queryClient.invalidateQueries({
        queryKey: studentKeys.detail(username),
        refetchType: "none",
      });
    },
  });
}
