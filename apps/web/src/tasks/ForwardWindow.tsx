import { ShareFatIcon as ShareFat } from "@phosphor-icons/react/ShareFat";
import type { TaskSummary } from "@veolms/contracts";
import { useState, type ReactElement, type RefObject } from "react";

import { LoadError } from "../components/LoadError";
import { useTaskTeam } from "../services/tasks";
import { useAuthStore } from "../store/auth.store";
import { SmallWindow } from "./SmallWindow";
import { PersonFace } from "./taskFields";
import {
  taskFaceClasses,
  taskFieldClasses,
  taskLabelClasses,
  taskQuietClasses,
  taskSendClasses,
} from "./taskPageStyles";

export type ForwardTask = Pick<TaskSummary, "id" | "assignee">;

/** Closing the window keeps what was filled in; Cancel and sending drop it. */
const kept = new Map<string, { personId: string | null; note: string }>();

/**
 * Forward: the task moves to the person chosen; whoever had it keeps tracking
 * it and the new person gets a card in their chat. `onForward` sends it.
 */
export function ForwardWindow({
  task,
  trigger,
  open,
  onOpenChange,
  onForward,
  anchor,
}: {
  task: ForwardTask;
  anchor?: RefObject<HTMLElement | null>;
  trigger: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onForward: (assigneeId: string, note: string) => Promise<unknown>;
}) {
  return (
    <SmallWindow
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      anchor={anchor}
      icon={ShareFat}
      title="Forward this task"
      line="You can still follow it."
    >
      {(close) => (
        <ForwardFields task={task} close={close} onForward={onForward} />
      )}
    </SmallWindow>
  );
}

function ForwardFields({
  task,
  close,
  onForward,
}: {
  task: ForwardTask;
  close: () => void;
  onForward: (assigneeId: string, note: string) => Promise<unknown>;
}) {
  const team = useTaskTeam();
  const viewerId = useAuthStore((state) => state.user?.id);
  const [search, setSearch] = useState("");
  const key = `${viewerId}:${task.id}`;
  const [{ personId, note }, setFilled] = useState(
    () => kept.get(key) ?? { personId: null as string | null, note: "" },
  );
  const fill = (next: { personId?: string; note?: string }) => {
    const filled = { personId, note, ...next };
    kept.set(key, filled);
    setFilled(filled);
  };
  const drop = () => {
    kept.delete(key);
    close();
  };
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needle = search.trim().toLowerCase();
  const all = (team.data?.people ?? []).filter(
    (person) => person.id !== task.assignee?.id,
  );
  const people = all.filter(
    (person) => !needle || person.name.toLowerCase().includes(needle),
  );
  const chosen = all.find((person) => person.id === personId);

  return (
    <form
      className="flex min-h-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        // A kept person may have the task by now, or have left the team.
        if (!chosen || sending) return;
        setSending(true);
        setError(null);
        onForward(chosen.id, note.trim()).then(
          drop,
          (failed: { message?: string }) => {
            setSending(false);
            setError(failed.message ?? "It could not be forwarded.");
          },
        );
      }}
    >
      <input
        type="text"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        // Enter picks the first name shown; it does not send.
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (people[0]) fill({ personId: people[0].id });
        }}
        placeholder="Find a person"
        aria-label="Find a person"
        className={`${taskFieldClasses} shrink-0`}
      />
      <div
        role="radiogroup"
        aria-label="Team"
        className="flex h-52 min-h-11 flex-col overflow-y-auto overscroll-contain"
      >
        {team.isPending ? (
          <p className="m-0 px-2 py-3 text-sm text-(--muted)">Loading…</p>
        ) : team.isError && !team.data ? (
          <LoadError
            compact
            subject="your team"
            retrying={team.isFetching}
            onRetry={() => void team.refetch()}
          />
        ) : people.length === 0 ? (
          <p className="m-0 px-2 py-3 text-sm text-(--muted)">
            Nobody with that name.
          </p>
        ) : (
          people.map((person) => (
            <label
              key={person.id}
              className="flex min-h-11 shrink-0 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm font-semibold text-(--text) hover:bg-(--hover) has-focus-visible:bg-(--hover)"
            >
              <input
                type="radio"
                name="forward-to"
                checked={person.id === personId}
                onChange={() => fill({ personId: person.id })}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className={`size-4.5 shrink-0 rounded-full border-solid ${person.id === personId ? "border-[5px] border-(--accent)" : "border border-[color-mix(in_srgb,var(--text)_35%,transparent)]"}`}
              />
              <span className={taskFaceClasses}>
                <PersonFace person={person} size={24} />
              </span>
              <span className="truncate">
                {person.name}
                {person.id === viewerId ? " (you)" : ""}
              </span>
            </label>
          ))
        )}
      </div>
      <label className="flex flex-col gap-1.5">
        <span className={taskLabelClasses}>A line for them (optional)</span>
        <input
          value={note}
          onChange={(event) => fill({ note: event.target.value })}
          maxLength={500}
          placeholder="Anything they should know"
          className={taskFieldClasses}
        />
      </label>
      {error ? (
        <p role="alert" className="m-0 text-xs font-medium text-rose-500">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" className={taskQuietClasses} onClick={drop}>
          Cancel
        </button>
        <button
          type="submit"
          className={`${taskSendClasses} min-w-40 justify-center`}
          disabled={!chosen || sending}
        >
          {chosen ? `Forward to ${chosen.name.split(" ")[0]}` : "Forward"}
        </button>
      </div>
    </form>
  );
}
