import { api } from "../../lib/api-client";
import type {
  StudentContactUpdateRequest,
  StudentContactUpdateResponse,
  StudentCreateRequest,
  StudentCreateResponse,
  StudentDeactivateRequest,
  StudentDeleteRequest,
  StudentDeletionPreview,
  StudentDetailResponse,
  StudentListParams,
  StudentListResponse,
} from "@veolms/contracts";

export const studentsService = {
  listStudents: (
    params?: StudentListParams,
    signal?: AbortSignal,
  ): Promise<StudentListResponse> => {
    return api.get<StudentListResponse>("/students", { params, signal });
  },

  getStudentByUsername: (username: string): Promise<StudentDetailResponse> => {
    return api.get<StudentDetailResponse>(
      `/students/${encodeURIComponent(username)}`,
    );
  },

  /** Staff add a student; courses chosen here are opened with the account. */
  createStudent: (
    input: StudentCreateRequest,
  ): Promise<StudentCreateResponse> => {
    return api.post<StudentCreateResponse>("/students", input);
  },

  updateStudentContact: (
    username: string,
    input: StudentContactUpdateRequest,
  ): Promise<StudentContactUpdateResponse> => {
    return api.patch<StudentContactUpdateResponse>(
      `/students/${encodeURIComponent(username)}/contact`,
      input,
    );
  },

  deactivateStudent: (
    username: string,
    input: StudentDeactivateRequest,
  ): Promise<void> => {
    return api.post<void>(
      `/students/${encodeURIComponent(username)}/deactivate`,
      input,
    );
  },

  restoreStudent: (username: string): Promise<void> => {
    return api.post<void>(`/students/${encodeURIComponent(username)}/restore`);
  },

  /** What deleting the student for good would erase, in numbers. */
  getStudentDeletion: (username: string): Promise<StudentDeletionPreview> => {
    return api.get<StudentDeletionPreview>(
      `/students/${encodeURIComponent(username)}/deletion`,
    );
  },

  deleteStudent: (
    username: string,
    input: StudentDeleteRequest,
  ): Promise<void> => {
    return api.post<void>(
      `/students/${encodeURIComponent(username)}/delete`,
      input,
    );
  },
};
