import type { DatabaseExecutor } from "@veolms/database";
import type { FastifyRequest } from "fastify";

import { httpError } from "../../../../lib/errors.ts";
import { createThreadsRepository } from "../threads/threads.repository.ts";
import { DiscussionErrors } from "./discussion.errors.ts";

/** Signed in by the VS Code extension's token and by no session. */
export function isEditorRequest(request: FastifyRequest): boolean {
  return Boolean(request.editorBearer && !request.session);
}

/** The extension reads a lab's posts, never a lesson's whole discussion. */
export async function refuseEditorWithoutLab(request: FastifyRequest) {
  // Runs before validation, so that the answer stays 401: presence only.
  const { assignmentId } = request.query as { assignmentId?: unknown };
  if (isEditorRequest(request) && !assignmentId) {
    throw httpError(401, "UNAUTHORIZED", "Authentication required");
  }
}

/**
 * Keeps the extension's token to posts about a lab, with no files. It is
 * told "not found" and never 401, which would sign it out: a lab can be
 * removed while its post is on screen.
 */
export function editorOnLabThreadsOnly<Request extends FastifyRequest>(
  database: DatabaseExecutor,
  threadIdOf: (request: Request) => string | null,
) {
  const threads = createThreadsRepository();
  return async (request: Request) => {
    if (!isEditorRequest(request)) return;
    const threadId = threadIdOf(request);
    const thread = threadId
      ? await threads.findThreadById(database, threadId)
      : null;
    if (!thread?.assignmentId) throw DiscussionErrors.threadNotFound();
    const body = request.body as { attachmentIds?: string[] } | undefined;
    if (body?.attachmentIds?.length) {
      throw httpError(
        400,
        "INVALID_ATTACHMENT",
        "Files cannot be attached from the editor.",
      );
    }
  };
}
