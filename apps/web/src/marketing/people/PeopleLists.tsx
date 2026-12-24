import {
  MARKETING_LISTS_PER_CAMPAIGN,
  type MarketingList,
} from "@veolms/contracts";
import { DotsThreeIcon as Dots } from "@phosphor-icons/react/DotsThree";
import { PencilSimpleIcon as Pencil } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { UsersThreeIcon as People } from "@phosphor-icons/react/UsersThree";
import { useState } from "react";

import { Button } from "../../components/Button";
import { CheckboxIndicator } from "../../components/Checkbox";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { ConfirmDeleteModal } from "../../ConfirmDeleteModal";
import { getApiError } from "../../lib/api-error";
import { useDeviceDraft } from "../../lib/autosync";
import { cn } from "../../lib/utils";
import {
  useDeletePeopleList,
  usePeopleLists,
  useRenamePeopleList,
} from "../../services/marketing";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { fieldClass } from "../../workshops/workshopHelpers";
import type { MarketingChannel } from "../marketingHelpers";
import { RowsSkeleton } from "../MarketingSkeletons";
import { FieldLabel, divideClass, dividerClass } from "../marketingUi";
import { SearchField } from "../SearchField";
import { AddPeopleDialog } from "./AddPeopleDialog";
import { ListPeopleDialog } from "./ListPeopleDialog";
import { listSummary } from "./peopleWords";

type Dialog =
  | { kind: "new" }
  | { kind: "add" | "people" | "rename" | "delete"; list: MarketingList };

/** Lists enough to need a search box. */
const MANY = 6;

function RenameDialog({
  list,
  onClose,
}: {
  list: MarketingList;
  onClose: () => void;
}) {
  const rename = useRenamePeopleList();
  const kept = useDeviceDraft({
    key: { entity: "people-list", entityId: list.id, scope: "name" },
    initialValue: list.name,
  });
  const { value: name, setValue: setName } = kept;
  // Saved or called off: nothing to bring back.
  const done = () => {
    kept.forget();
    onClose();
  };
  return (
    <ConfirmActionModal
      id="rename-list"
      isOpen
      isPending={rename.isPending}
      confirmDisabled={!name.trim()}
      onClose={done}
      onConfirm={() =>
        rename.mutate({ id: list.id, name: name.trim() }, { onSuccess: done })
      }
      icon={Pencil}
      title="Rename list"
      description="Only your team sees this."
      cancelLabel="Cancel"
      confirmLabel="Save"
      pendingLabel="Saving…"
    >
      <div>
        <FieldLabel htmlFor="rename-list-name">Name</FieldLabel>
        <input
          id="rename-list-name"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          className={`${fieldClass} w-full`}
        />
      </div>
      {rename.error ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          {getApiError(rename.error).message}
        </p>
      ) : null}
    </ConfirmActionModal>
  );
}

/** The saved lists of people from outside: tick the ones to add. */
export function PeopleLists({
  channel,
  value,
  onChange,
}: {
  channel: MarketingChannel;
  value: readonly string[];
  onChange: (listIds: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const query = usePeopleLists(search);
  const remove = useDeletePeopleList();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const lists = query.data?.pages.flatMap((page) => page.lists) ?? [];
  const close = () => setDialog(null);
  const full = value.length >= MARKETING_LISTS_PER_CAMPAIGN;
  const toggle = (id: string) =>
    onChange(
      value.includes(id)
        ? value.filter((other) => other !== id)
        : [...value, id],
    );

  return (
    <div className="grid min-w-0 gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[13px] font-semibold text-(--text)">
          People from outside
        </h3>
        <Button variant="helper" onClick={() => setDialog({ kind: "new" })}>
          <UserPlus size={16} />
          Import or add
        </Button>
      </div>
      {search || lists.length > MANY ? (
        <SearchField label="Search lists" value={search} onSearch={setSearch} />
      ) : null}
      {lists.length ? (
        <ul
          aria-label="Lists"
          className={cn(
            "m-0 max-h-72 list-none overflow-y-auto overscroll-contain rounded-xl border p-0",
            dividerClass,
            divideClass,
          )}
        >
          {lists.map((list) => {
            const chosen = value.includes(list.id);
            return (
              <li key={list.id} className="flex items-center gap-1 pr-1.5">
                <label
                  className={cn(
                    "relative flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-(--accent)",
                    full && !chosen && "cursor-not-allowed opacity-55",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={chosen}
                    disabled={full && !chosen}
                    onChange={() => toggle(list.id)}
                    className="sr-only"
                  />
                  <CheckboxIndicator checked={chosen} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-(--text)">
                      {list.name}
                    </span>
                    <span className="block truncate text-xs text-(--muted)">
                      {listSummary(list, channel)}
                    </span>
                  </span>
                </label>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    aria-label={`Actions for ${list.name}`}
                    className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
                  >
                    <Dots size={20} weight="bold" aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem
                      dismissBeforeClick
                      onClick={() => setDialog({ kind: "people", list })}
                    >
                      <People />
                      See people
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      dismissBeforeClick
                      onClick={() => setDialog({ kind: "add", list })}
                    >
                      <UserPlus />
                      Add people
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      dismissBeforeClick
                      onClick={() => setDialog({ kind: "rename", list })}
                    >
                      <Pencil />
                      Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      dismissBeforeClick
                      onClick={() => setDialog({ kind: "delete", list })}
                      className="text-rose-500 data-highlighted:text-rose-500"
                    >
                      <Trash />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
          {query.hasNextPage ? (
            <li>
              <InfiniteListEnd
                hasNextPage
                isFetchingNextPage={query.isFetchingNextPage}
                fetchNextPage={query.fetchNextPage}
                label="lists"
                loading={
                  <RowsSkeleton
                    label="Loading more lists"
                    rows={2}
                    rowClassName="px-3 py-2"
                  />
                }
              />
            </li>
          ) : null}
        </ul>
      ) : query.isPending ? null : (
        <p className="m-0 text-[13px] text-(--muted)">
          {query.isError
            ? "The lists couldn’t load."
            : search
              ? "Nothing matches."
              : "No lists yet. Import a CSV or JSON file, or type people in."}
        </p>
      )}
      {remove.error ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          {getApiError(remove.error).message}
        </p>
      ) : null}

      {dialog?.kind === "new" || dialog?.kind === "add" ? (
        <AddPeopleDialog
          list={dialog.kind === "add" ? dialog.list : undefined}
          onClose={close}
          onSaved={(list) => {
            close();
            if (!value.includes(list.id) && !full)
              onChange([...value, list.id]);
          }}
        />
      ) : null}
      {dialog?.kind === "people" ? (
        <ListPeopleDialog
          // Its count follows people being taken off.
          list={lists.find(({ id }) => id === dialog.list.id) ?? dialog.list}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "rename" ? (
        <RenameDialog list={dialog.list} onClose={close} />
      ) : null}
      <ConfirmDeleteModal
        isOpen={dialog?.kind === "delete"}
        title="Delete this list?"
        message="Its people are deleted too. Campaigns still waiting to send skip them."
        onClose={close}
        onConfirm={() => {
          if (dialog?.kind !== "delete") return;
          const { id } = dialog.list;
          close();
          remove.mutate(id, {
            onSuccess: () => onChange(value.filter((other) => other !== id)),
          });
        }}
      />
    </div>
  );
}
