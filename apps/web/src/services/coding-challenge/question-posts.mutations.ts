import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CreateQuestionThreadRequest } from "@veolms/contracts";
import { getApiError } from "../../lib/api-error";
import type { LocalComposerAttachment } from "../learning-interactions/attachment-model";
import type { DiscussionAttachmentUploadContext } from "../learning-interactions/learning-interactions.service";
import { uploadInteractionAttachments } from "../learning-interactions/interaction-attachment-upload";
import { questionPostsKeys } from "./question-posts.keys";
import { questionPostsService } from "./question-posts.service";

/** The question has closed its posts to the learner since they were read. */
export const isDiscussionClosed = (error: unknown) =>
  getApiError(error).code === "DISCUSSION_CLOSED";

export function useCreateQuestionThread(assignmentId: string) {
  const queryClient = useQueryClient();
  const refetch = () =>
    queryClient.invalidateQueries({
      queryKey: questionPostsKeys.assignment(assignmentId),
    });
  return useMutation({
    mutationFn: async ({
      payload,
      attachments,
      context,
    }: {
      payload: CreateQuestionThreadRequest;
      attachments: readonly LocalComposerAttachment[];
      /** Where uploads belong: the question's course and lesson. */
      context?: DiscussionAttachmentUploadContext;
    }) => {
      const uploaded = await uploadInteractionAttachments(
        attachments,
        () => {},
        context,
      );
      return questionPostsService.create(assignmentId, {
        ...payload,
        ...(uploaded.length
          ? { attachmentIds: uploaded.map((one) => one.id) }
          : {}),
      });
    },
    onSuccess: refetch,
    onError: (error) => (isDiscussionClosed(error) ? refetch() : undefined),
  });
}
