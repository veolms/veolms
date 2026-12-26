import { ShareFatIcon as ShareFat } from "@phosphor-icons/react/ShareFat";
import type { TaskSummary } from "@veolms/contracts";
import { useState } from "react";

import { useForwardTask, useTaskTeam } from "../services/tasks";
import { AssigneeAvatar } from "../support/inbox/supportQueueCatalog";
import { SearchField } from "../team/TeamBits";
import { TaskDialog } from "./TaskDialog";
import {
  taskFieldClasses,
  taskLabelClasses,
  taskQuietClasses,
  taskSendClasses,
} from "./taskStyles";
import { LoadError } from "../components/LoadError";

/**
 * Forward: the task moves to the person chosen; whoever had it keeps
 * tracking it and the new person gets a card in their chat.
 */
export function ForwardDialog({
  task,
  onClose,
}: {
  task: Pick<TaskSummary, "id" | "assignee">;
  onClose: () => void;
}) {
  const team = useTaskTeam();
  const forward = useForwardTask(task.id);
  const [search, setSearch] = useState("");
  const [personId, setPersonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const needle = search.trim().toLowerCase();
  const people = (team.data?.people ?? []).filter(
    (person) =>
      person.id !== task.assignee?.id &&
      (!needle || person.name.toLowerCase().includes(needle)),
  );
  const chosen = people.find((person) => person.id === personId);

  return (
    <TaskDialog title={`Forward #${task.id}`} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!personId || forward.isPending) return;
          forward.mutate(
            {
              assigneeId: personId,
              ...(note.trim() ? { note: note.trim() } : {}),
            },
            { onSuccess: onClose },
          );
        }}
        className="flex flex-col gap-4"
      >
        <p className="m-0 text-sm text-(--muted)">
          The task moves to them. You can still follow it from Given by me.
        </p>
        <SearchField
          value={search}
          onChange={setSearch}
          label="Find a person"
          placeholder="Find a person"
          autoFocus
        />
        <ul
          aria-label="Team"
          className="m-0 flex max-h-64 list-none flex-col gap-1 overflow-y-auto p-0"
        >
          {team.isPending ? (
            <li className="px-2 py-3 text-sm text-(--muted)">Loading…</li>
          ) : team.isError && !team.data ? (
            <li>
              <LoadError
                compact
                subject="your team"
                retrying={team.isFetching}
                onRetry={() => void team.refetch()}
              />
            </li>
          ) : people.length === 0 ? (
            <li className="px-2 py-3 text-sm text-(--muted)">
              Nobody to forward to.
            </li>
          ) : (
            people.map((person) => (
              <li key={person.id}>
                <button
                  type="button"
                  aria-pressed={person.id === personId}
                  onClick={() => setPersonId(person.id)}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-semibold text-(--text) transition-colors hover:bg-(--hover) aria-pressed:bg-(--accent)/12 aria-pressed:ring-1 aria-pressed:ring-(--accent)/40"
                >
                  <AssigneeAvatar person={person} size={28} />
                  <span className="truncate">{person.name}</span>
                </button>
              </li>
            ))
          )}
        </ul>
        <label className="flex flex-col gap-1.5">
          <span className={taskLabelClasses}>A line for them (optional)</span>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={500}
            placeholder="Anything they should know"
            className={taskFieldClasses}
          />
        </label>
        {forward.error ? (
          <p role="alert" className="m-0 text-xs font-medium text-rose-500">
            {forward.error.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={taskQuietClasses} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={taskSendClasses}
            disabled={!personId || forward.isPending}
          >
            <ShareFat size={17} weight="fill" aria-hidden="true" />
            {forward.isPending
              ? "Forwarding…"
              : chosen
                ? `Forward to ${chosen.name.split(" ")[0]}`
                : "Forward"}
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}
