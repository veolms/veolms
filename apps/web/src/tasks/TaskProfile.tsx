import { createContext, useContext, type ReactNode } from "react";
import type { TaskPerson } from "@veolms/contracts";

import { StudentProfilePopup } from "../students/StudentProfilePopup";

/** What a person's profile box needs from the Tasks page. */
export const TaskProfileContext = createContext<{
  viewerId: string | undefined;
  /** How many tasks they have, for who may see the team's numbers. */
  noteOf: (userId: string) => ReactNode;
  onMessage: (userId: string) => void;
  onWanted: () => void;
}>({
  viewerId: undefined,
  noteOf: () => undefined,
  onMessage: () => {},
  onWanted: () => {},
});

/**
 * A person on a task, as a button that opens their profile box. Someone
 * without a username has no profile to show.
 */
export function TaskProfile({
  person,
  label,
  className,
  children,
}: {
  person: TaskPerson;
  /** The button's name, when what is in it does not say. */
  label?: string;
  className: string;
  children: ReactNode;
}) {
  const { viewerId, noteOf, onMessage, onWanted } =
    useContext(TaskProfileContext);
  if (!person.username) return <span className={className}>{children}</span>;
  return (
    <StudentProfilePopup
      note={noteOf(person.id)}
      student={{
        id: person.id,
        username: person.username,
        displayName: person.name,
        avatarUrl: person.avatarUrl,
      }}
      // Nobody writes to themselves.
      onMessage={person.id === viewerId ? undefined : onMessage}
      trigger={
        <button
          type="button"
          aria-label={label ?? `Profile of ${person.name}`}
          onPointerEnter={onWanted}
          onFocus={onWanted}
          className={`cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${className}`}
        >
          {children}
        </button>
      }
    />
  );
}
