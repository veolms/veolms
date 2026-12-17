import type { ChatRoomDetail } from "@veolms/contracts";

import { getApiError } from "../lib/api-error";
import { useAddTeamMembers } from "../services/chat";
import { ListPanelHeader } from "./ChatControls";
import {
  LEARNER_TASKS_NOTE,
  PeoplePicker,
  usePickedPeople,
} from "./PeoplePicker";

/** Group info > "Add people": the New group picker, then Add. */
export function AddPeoplePanel({
  room,
  memberIds,
  onBack,
  onAdded,
}: {
  room: ChatRoomDetail;
  /** People already in the group (the loaded part of its list). */
  memberIds: ReadonlySet<string>;
  onBack: () => void;
  onAdded: (count: number) => void;
}) {
  const { picked, toggle } = usePickedPeople();
  const add = useAddTeamMembers();
  return (
    <aside
      aria-label="Add people"
      className="flex h-full min-h-0 w-full flex-col bg-(--chat-panel)"
    >
      <ListPanelHeader title="Add people" onBack={onBack}>
        <button
          type="button"
          disabled={picked.length === 0 || add.isPending}
          onClick={() =>
            add.mutate(
              { roomId: room.id, userIds: picked.map((p) => p.id) },
              { onSuccess: () => onAdded(picked.length) },
            )
          }
          className="h-9 cursor-pointer rounded-full border-0 bg-(--accent) px-4 text-[0.85rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
        >
          {add.isPending ? "Adding…" : "Add"}
        </button>
      </ListPanelHeader>
      {picked.some((p) => p.learner) ? (
        <p className="m-0 px-4 pb-2 text-[0.8rem] text-(--muted)">
          {LEARNER_TASKS_NOTE}
        </p>
      ) : null}
      {add.isError ? (
        <p role="alert" className="m-0 px-4 pb-2 text-sm text-rose-500">
          {getApiError(add.error).message}
        </p>
      ) : null}
      <PeoplePicker
        picked={picked}
        onToggle={toggle}
        hideIds={memberIds}
        onEscape={onBack}
      />
    </aside>
  );
}
