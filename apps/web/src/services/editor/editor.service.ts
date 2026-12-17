import {
  editorHandoffResponseSchema,
  type EditorHandoffResponse,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

/** Signing the VS Code extension in (the /editor/connect page). */
export const editorService = {
  /** A one-time code (60 seconds) the website hands to the editor. */
  async startSignIn(): Promise<EditorHandoffResponse> {
    return editorHandoffResponseSchema.parse(
      await api.post<unknown>("/auth/editor/handoff"),
    );
  },
};
