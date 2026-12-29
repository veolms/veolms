import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { MenuAction, MenuDivider } from "./CourseActionMenu";

/**
 * What changes on a card for the copy of a course kept on this device (the
 * Downloads page): pressing it plays a kept lesson.
 */
export interface CourseCardDeviceCopy {
  /** The lesson page of the kept lesson to open. */
  href: string;
  /** In place of the facts line: "3 of 24 lessons · 420 MB". */
  summary: string;
  onRemove: () => void;
}

export function CourseCardDeviceMenu({
  copy,
  overviewPath,
  onOverview,
  closeThen,
}: {
  copy: CourseCardDeviceCopy;
  overviewPath: string;
  onOverview: () => void;
  closeThen: (action: () => void) => void;
}) {
  // The overview page needs the internet.
  const online = useOnlineStatus();
  return (
    <>
      {online ? (
        <>
          <MenuAction
            Icon={Eye}
            label="Course Overview"
            href={overviewPath}
            onClick={() => closeThen(onOverview)}
          />
          <MenuDivider />
        </>
      ) : null}
      <MenuAction
        Icon={Trash}
        label="Remove downloads"
        destructive
        onClick={() => closeThen(copy.onRemove)}
      />
    </>
  );
}
