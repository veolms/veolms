import type { QuizStatus } from "@veolms/contracts";
import type { ReactElement } from "react";

import { TaskMenu } from "../../tasks/TaskMenu";
import { QUIZ_STATUS, StatusIcon } from "./quizLook";

/** Draft or published; "archived" is not offered, as on the server. */
export function StatusMenu({
  value,
  onPick,
  trigger,
}: {
  value: QuizStatus;
  onPick: (status: "draft" | "published") => void;
  trigger: ReactElement;
}) {
  return (
    <TaskMenu
      heading="Who can see it?"
      value={value === "archived" ? null : value}
      options={(["published", "draft"] as const).map((status) => ({
        value: status,
        label: QUIZ_STATUS[status].label,
        note: QUIZ_STATUS[status].note,
        icon: <StatusIcon status={status} size={18} />,
      }))}
      onPick={onPick}
      trigger={trigger}
    />
  );
}
