import { useContext, useState, type ReactElement, type ReactNode } from "react";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";

import { Drawer, DrawerContent } from "../components/ui/drawer";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import {
  getPublicProfilePath,
  ProfileNavigationContext,
} from "../profiles/ProfileLink";
import { CopyButton } from "./CopyButton";
import { StudentAvatar } from "./StudentAvatar";

export interface ProfilePerson {
  id: string;
  username: string;
  displayName: string;
  email?: string | null;
  phoneNo?: string | null;
  avatarUrl?: string | null;
}

const actionClasses =
  "flex min-h-14 cursor-pointer items-center justify-center gap-2 border-0 bg-transparent text-sm font-semibold text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-3 focus-visible:outline-(--accent) sm:min-h-12";

/**
 * A student's picture and name, from the list: the picture, how to reach them,
 * a message and their profile page. A pop-up beside the name; a sheet from the
 * bottom on a phone.
 */
export function StudentProfilePopup({
  student,
  trigger,
  onMessage,
  note,
}: {
  student: ProfilePerson;
  /** The button that opens it: the row's picture and name. */
  trigger: ReactElement;
  /** Left out: there is no Message button. */
  onMessage?: (studentId: string) => void;
  /** A line under the username: what this list knows about the person. */
  note?: ReactNode;
}) {
  const phone = useSidePanelVariant() === "phone";
  const navigateTo = useContext(ProfileNavigationContext);
  const [open, setOpen] = useState(false);
  const path = getPublicProfilePath(student.username);
  // The pop-up's own step for Back goes first: gone later, it would take the
  // page just opened with it.
  const leave = (then: () => void) =>
    beneathBackEntry(() => {
      setOpen(false);
      then();
    });
  const contacts = [
    ["email", student.email],
    ["phone number", student.phoneNo],
  ] as const;

  const body = (
    // A press in here is not a press on the row behind.
    <div onClick={(event) => event.stopPropagation()}>
      <div className="grid grid-cols-1 justify-items-center px-4 pt-7 pb-3.5 text-center">
        <span className="mb-3">
          <StudentAvatar
            name={student.displayName}
            src={student.avatarUrl}
            size={88}
          />
        </span>
        <strong className="max-w-full text-lg/6.5 font-bold break-words text-(--text)">
          {student.displayName}
        </strong>
        <span className="max-w-full truncate text-sm text-(--muted)">
          @{student.username}
        </span>
        {note ? (
          <span className="mt-1.5 text-sm text-(--text)">{note}</span>
        ) : null}
        <div className="mt-2 grid w-full grid-cols-1 justify-items-center">
          {contacts.map(([name, value]) =>
            value ? (
              <CopyButton
                key={name}
                text={value}
                label={`Copy ${name} ${value}`}
                className="flex min-h-11 max-w-full items-center gap-2 pl-5.5 text-sm text-(--text) sm:min-h-8"
              >
                <span className="min-w-0 truncate">{value}</span>
              </CopyButton>
            ) : null,
          )}
        </div>
      </div>
      <div
        className={`grid ${onMessage ? "grid-cols-2" : "grid-cols-1"} border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--text)_4%,transparent)]`}
      >
        {onMessage ? (
          <button
            type="button"
            className={actionClasses}
            onClick={() => leave(() => onMessage(student.id))}
          >
            <ChatCircleText size={17} aria-hidden="true" />
            Message
          </button>
        ) : null}
        <button
          type="button"
          className={`${actionClasses} ${onMessage ? "border-l! border-[color-mix(in_srgb,var(--text)_8%,transparent)]!" : ""}`}
          onClick={() => leave(() => path && navigateTo?.(path))}
        >
          View profile
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  if (phone)
    return (
      <>
        <span
          className="contents"
          onClick={(event) => {
            event.stopPropagation();
            setOpen(true);
          }}
        >
          {trigger}
        </span>
        <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
          <DrawerContent
            aria-label={`Profile of ${student.displayName}`}
            className="bg-(--surface)"
          >
            {body}
          </DrawerContent>
        </Drawer>
      </>
    );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={trigger}
        onClick={(event) => event.stopPropagation()}
      />
      <PopoverContent
        side="right"
        align="start"
        collisionPadding={12}
        aria-label={`Profile of ${student.displayName}`}
        className="w-80 max-w-[calc(100vw-1.5rem)]! overflow-hidden rounded-2xl p-0"
      >
        {body}
      </PopoverContent>
    </Popover>
  );
}
