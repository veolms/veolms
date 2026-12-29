import { XIcon as X } from "@phosphor-icons/react/X";
import type { MeetingPerson } from "@veolms/contracts";

export type Person = Pick<MeetingPerson, "userId" | "name" | "avatarUrl"> & {
  email?: string | null;
};

export function Avatar({ person }: { person: Person }) {
  return person.avatarUrl ? (
    <img
      src={person.avatarUrl}
      alt=""
      className="size-7 shrink-0 rounded-full object-cover"
    />
  ) : (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--accent)/12 text-xs font-bold text-(--accent-ink,var(--accent))">
      {person.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The chosen people, each with an x when they can be taken out. */
export function PeopleChips({
  people,
  onRemove,
  disabled,
}: {
  people: Person[];
  onRemove?: (userId: string) => void;
  disabled?: boolean;
}) {
  if (people.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {people.map((person) => (
        <li
          key={person.userId}
          className="flex items-center gap-1.5 rounded-full bg-(--surface-strong) py-1 pr-1.5 pl-1 text-[0.8rem] font-medium text-(--text)"
        >
          <Avatar person={person} />
          <span className="max-w-36 truncate">{person.name}</span>
          {onRemove ? (
            <button
              type="button"
              onClick={() => onRemove(person.userId)}
              disabled={disabled}
              aria-label={`Remove ${person.name}`}
              className="flex size-5 cursor-pointer items-center justify-center rounded-full text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              <X size={12} weight="bold" />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
