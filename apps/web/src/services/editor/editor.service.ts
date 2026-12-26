import {
  editorHandoffResponseSchema,
  editorOutlineSchema,
  type EditorHandoffResponse,
  type EditorOutline,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

/** What the website asks on the VS Code extension's behalf. */
export const editorService = {
  /** A course as the extension's panel lists it. */
  async courseOutline(courseId: string): Promise<EditorOutline> {
    return editorOutlineSchema.parse(
      await api.get<unknown>(
        `/editor/courses/${encodeURIComponent(courseId)}/outline`,
      ),
    );
  },

  /** A one-time code (60 seconds) the website hands to the editor. */
  async startSignIn(): Promise<EditorHandoffResponse> {
    return editorHandoffResponseSchema.parse(
      await api.post<unknown>("/auth/editor/handoff"),
    );
  },
};
