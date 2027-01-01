import { useMutation } from "@tanstack/react-query";
import type { EditorHandoffResponse } from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { editorService } from "./editor.service";

export function useStartEditorSignIn() {
  return useMutation<EditorHandoffResponse, ApiError>({
    mutationFn: () => editorService.startSignIn(),
  });
}
