import { useQuery } from "@tanstack/react-query";
import type { EditorOutline } from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { editorService } from "./editor.service";

export function useEditorOutline(
  courseId: string,
  options: { enabled: boolean },
) {
  return useQuery<EditorOutline, ApiError>({
    queryKey: ["editor", "outline", courseId],
    queryFn: () => editorService.courseOutline(courseId),
    enabled: options.enabled,
    staleTime: 60_000,
  });
}
