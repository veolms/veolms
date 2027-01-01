import type { StaffQuizRow } from "@veolms/contracts";
import type { ReactElement } from "react";

import { TaskMenu } from "../../tasks/TaskMenu";
import { publishedNote, QUIZ_STATUS, StatusIcon } from "./quizLook";

/** Draft or published; "archived" is not offered, as on the server. */
export function StatusMenu({
  quiz,
  onPick,
  trigger,
}: {
  quiz: Pick<StaffQuizRow, "status" | "lessons" | "inNote">;
  onPick: (status: "draft" | "published") => void;
  trigger: ReactElement;
}) {
  return (
    <TaskMenu
      heading="Who can see it?"
      value={quiz.status === "archived" ? null : quiz.status}
      options={(["published", "draft"] as const).map((status) => ({
        value: status,
        label: QUIZ_STATUS[status].label,
        note:
          status === "published"
            ? publishedNote(quiz)
            : QUIZ_STATUS[status].note,
        icon: <StatusIcon status={status} size={18} />,
      }))}
      onPick={onPick}
      trigger={trigger}
    />
  );
}
