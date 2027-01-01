import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { Button } from "../../components/Button";
import { useCapabilities } from "../../services/authorization";
import { useAuthStore } from "../../store/auth.store";
import { DashedAddRow } from "./CourseEditSection";

export interface AddSectionButtonProps {
  /** The course's creator (a new course is the user's own). */
  creatorId: string | null | undefined;
  /** A section is being made: the button says so and waits. */
  creating: boolean;
  /** Something else is moving sections: the button waits. */
  busy: boolean;
  onAdd: () => void;
  /** In the part header, or as the dashed row at the end of the list. */
  place: "header" | "row";
}

/**
 * "Add section": in the Curriculum part's header and as the dashed row
 * where the new section appears. Shown only to whoever may change this
 * course's sections, as the curriculum shows its own actions.
 */
export function AddSectionButton({
  creatorId,
  creating,
  busy,
  onAdd,
  place,
}: AddSectionButtonProps) {
  const capabilities = useCapabilities();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const may = capabilities.canOnCourse("course.curriculum.update", {
    creatorId: creatorId ?? currentUserId ?? null,
  });
  if (!may) return null;

  const spinner = (
    <CircleNotch size={16} className="animate-spin" aria-hidden="true" />
  );
  const words = creating ? "Creating..." : "Add section";

  if (place === "row") {
    return (
      <DashedAddRow
        icon={Plus}
        busy={creating ? spinner : undefined}
        disabled={creating || busy}
        onClick={onAdd}
      >
        {words}
      </DashedAddRow>
    );
  }
  return (
    <Button
      variant="helper"
      disabled={creating || busy}
      onClick={onAdd}
      className="h-9 px-3.5 max-sm:h-11"
    >
      {creating ? spinner : <Plus size={16} weight="bold" aria-hidden="true" />}
      {words}
    </Button>
  );
}
