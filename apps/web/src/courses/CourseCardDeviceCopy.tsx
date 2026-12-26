import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { MenuAction, MenuDivider } from "./CourseActionMenu";

/**
 * What changes on a card for the copy of a course kept on this device (the
 * Downloads page): it leads to the kept lessons and plays one of them.
 */
export interface CourseCardDeviceCopy {
  /** Where the course's kept lessons are listed. */
  href: string;
  /** In place of the facts line: "3 of 24 lessons · 420 MB". */
  summary: string;
  /** Opens a kept lesson, or `href` when none plays. */
  onPlay: () => void;
  onRemove: () => void;
}

export function CourseCardDeviceMenu({
  copy,
  overviewPath,
  onOpen,
  onOverview,
  closeThen,
}: {
  copy: CourseCardDeviceCopy;
  overviewPath: string;
  onOpen: () => void;
  onOverview: () => void;
  closeThen: (action: () => void) => void;
}) {
  return (
    <>
      <MenuAction
        Icon={DownloadSimple}
        label="Open downloads"
        href={copy.href}
        onClick={() => closeThen(onOpen)}
      />
      <MenuAction
        Icon={Eye}
        label="Course Overview"
        href={overviewPath}
        onClick={() => closeThen(onOverview)}
      />
      <MenuDivider />
      <MenuAction
        Icon={Trash}
        label="Remove downloads"
        destructive
        onClick={() => closeThen(copy.onRemove)}
      />
    </>
  );
}
