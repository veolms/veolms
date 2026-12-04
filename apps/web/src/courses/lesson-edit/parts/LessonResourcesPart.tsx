import type {
  CreateLessonResourceRequest,
  LessonResource,
} from "@veolms/contracts";
import {
  LessonResourceManager,
  type LessonResourceItem,
} from "../../lesson-resources/LessonResourceManager";

export interface LessonResourcesPartProps {
  /** "card": the curriculum's lesson card. "page": the Edit lesson page. */
  layout: "card" | "page";
  courseId: string | null;
  lessonId: string;
  resources: LessonResourceItem[];
  disabled?: boolean;
  onCreateResource: (
    payload: CreateLessonResourceRequest,
  ) => Promise<LessonResource>;
  onResourceAdded: (resource: LessonResourceItem) => void;
  onDeleteResource: (resourceId: string) => Promise<void>;
  onResourceRemoved: (resource: LessonResourceItem) => void;
}

/**
 * A lesson's resources: the list and the uploader. Resources save on their
 * own as they are added or removed. Shared by the curriculum's lesson card
 * and the Edit lesson page.
 */
export function LessonResourcesPart({
  layout,
  ...managerProps
}: LessonResourcesPartProps) {
  const manager = <LessonResourceManager {...managerProps} />;
  return layout === "page" ? (
    <div className="flex w-full max-w-3xl flex-col">{manager}</div>
  ) : (
    manager
  );
}
