import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CreditCardIcon as CreditCard } from "@phosphor-icons/react/CreditCard";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FunnelSimpleIcon as Funnel } from "@phosphor-icons/react/FunnelSimple";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { UserIcon as User } from "@phosphor-icons/react/User";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import type {
  WorkshopAdmin,
  WorkshopRegistrant,
  WorkshopRegistrantSource,
} from "@veolms/contracts";
import { useRef, useState } from "react";

import { LoadError } from "../components/LoadError";
import { MultiSelectFilter } from "../components/MultiSelectFilter";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  ADDRESS_KEYS,
  readSelection,
  useAddressFilters,
  useSearchBox,
  writeSelection,
} from "../components/useAddressFilters";
import { getApiError } from "../lib/api-error";
import {
  useAddWorkshopRegistrant,
  useRemoveWorkshopRegistrant,
  useWorkshopRegistrants,
} from "../services/workshops";
import { StudentAvatar } from "../students/StudentAvatar";
import { SmallWindow } from "../tasks/SmallWindow";
import { taskFieldClasses } from "../tasks/taskStyles";
import {
  MenuAction,
  noButton,
  panelCardClasses,
  panelLineClasses,
  WindowButtons,
  type SayDone,
} from "./LivePanelParts";
import { dayName, type LiveState } from "./liveTimes";
import { PeoplePicker, type Person } from "./PeoplePicker";
import { WorkshopImport } from "./WorkshopCsvImport";
import { workshopRegistrantsCsvUrl } from "./workshopHelpers";

/** People shown before "Show more"; more are fetched as they are asked for. */
const FEW = 20;

const WAYS = [
  ["free", "Signed up", User],
  ["order", "Paid", CreditCard],
  ["admin", "Added by staff", UserPlus],
  ["course", "Course learner", BookOpen],
] as const satisfies readonly (readonly [
  WorkshopRegistrantSource,
  string,
  typeof User,
])[];
const wayOf = (source: WorkshopRegistrantSource) =>
  WAYS.find(([way]) => way === source)![1];

const squareClasses =
  "grid size-11! shrink-0 cursor-pointer place-items-center rounded-xl! border-0 bg-(--surface-strong) p-0! text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

/** What stands at the right of a person: how they came in, then whether they came. */
function wordOf(
  person: WorkshopRegistrant,
  workshop: WorkshopAdmin,
  over: boolean,
): string {
  if (person.declinedAt) return "Not going";
  if (!over) return wayOf(person.source);
  const days = workshop.sessions.length;
  const joined = person.joinedSessionIds.length;
  if (days > 1) return `${joined} of ${days} days`;
  return joined ? "Joined" : "Did not join";
}

/** Who is in a workshop: find, add, remove, bring in and take out a list. */
export function WorkshopPeople({
  workshop,
  state,
  canManage,
  now,
  say,
}: {
  workshop: WorkshopAdmin;
  state: LiveState;
  canManage: boolean;
  now: number;
  say: SayDone;
}) {
  const workshopId = workshop.id;
  const [address, setAddress] = useAddressFilters([
    ADDRESS_KEYS.person,
    ADDRESS_KEYS.way,
    ADDRESS_KEYS.exceptWay,
  ]);
  const search = address.pq.trim();
  const searchBox = useSearchBox(search, (pq) => setAddress({ pq }));
  const ways = readSelection(
    address.way,
    address.xw,
    WAYS.map(([way]) => way),
  );
  const people = useWorkshopRegistrants(workshopId, {
    search,
    sources: ways.selected,
    exclude: ways.mode === "exclude",
  });
  const last = people.data?.pages.at(-1);
  const total = last?.total ?? 0;
  const loaded = (people.data?.pages ?? []).flatMap((page) => page.items);
  // Another search or choice starts at its beginning again.
  const view = `${search}|${address.way}|${address.xw}`;
  const [asked, setAsked] = useState({ view, rows: FEW });
  const shown = asked.view === view ? asked.rows : FEW;
  const rows = loaded.slice(0, shown);
  const left = total - rows.length;
  const showMore = () => {
    const next = shown + FEW;
    setAsked({ view, rows: next });
    if (next > loaded.length && people.hasNextPage) void people.fetchNextPage();
  };

  const over = state === "ended";
  const canAdd = canManage && workshop.status !== "cancelled";
  const add = useAddWorkshopRegistrant();
  const remove = useRemoveWorkshopRegistrant();
  const [window, setWindow] = useState<"add" | "import" | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [removes, setRemoves] = useState<WorkshopRegistrant | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const barMoreRef = useRef<HTMLButtonElement>(null);

  // The server takes them one at a time, by the email of their account.
  const addAll = async (picked: Person[]) => {
    setAdding(true);
    setAddError(null);
    let done = 0;
    try {
      for (const person of picked) {
        if (!person.email)
          throw new Error(`${person.name} has no email, so can't be added.`);
        await add.mutateAsync({ workshopId, email: person.email });
        done += 1;
      }
      setWindow(null);
      say(`${done === 1 ? "1 person" : `${done} people`} added and told.`);
    } catch (failure) {
      const message =
        failure instanceof Error && !("code" in failure)
          ? failure.message
          : getApiError(failure).message;
      setAddError(
        `${message || "Couldn't add them."}${done > 0 ? ` ${done} of ${picked.length} are added.` : ""}`,
      );
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      <div ref={barRef} className="flex gap-2">
        <label
          className={`${taskFieldClasses} flex min-w-0 items-center gap-2.5`}
        >
          <MagnifyingGlass
            size={16}
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
          <input
            type="search"
            value={searchBox.text}
            onChange={(event) => searchBox.type(event.target.value)}
            placeholder="Name or email"
            aria-label="Search people by name or email"
            autoComplete="off"
            className="native-search-clear-hidden h-10 min-w-0 flex-1 border-0 bg-transparent p-0 text-base! text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm!"
          />
        </label>
        <MultiSelectFilter
          name="How they came in"
          buttonLabel={
            ways.selected.length === 0
              ? "everybody"
              : `${ways.mode === "exclude" ? "all but " : ""}${ways.selected
                  .map((way) => wayOf(way as WorkshopRegistrantSource))
                  .join(", ")}`
          }
          buttonLeading={
            <Funnel
              size={18}
              weight={ways.selected.length > 0 ? "fill" : "regular"}
              aria-hidden="true"
            />
          }
          noun=""
          groups={[
            {
              id: "ways",
              options: WAYS.map(([way, label, WayIcon]) => ({
                id: way,
                label: last ? `${label} (${last.sources[way]})` : label,
                leading: (
                  <WayIcon
                    size={18}
                    aria-hidden="true"
                    className="shrink-0 text-(--muted)"
                  />
                ),
              })),
            },
          ]}
          value={ways}
          defaultValue={{ selected: [], mode: "include" }}
          onChange={(next) => {
            const { chosen, except } = writeSelection(next);
            setAddress({ way: chosen, xw: except });
          }}
          // Narrow enough to stay inside the panel.
          contentClassName="w-68"
          // Only its icon: the row is as wide as the panel.
          triggerClassName={`${squareClasses} w-11! min-w-0! justify-center! gap-0! [&>span]:hidden [&>svg:not(:first-child)]:hidden ${ways.selected.length > 0 ? "ring-2 ring-(--accent) ring-inset" : ""}`}
        />
        {canAdd ? (
          <SmallWindow
            anchor={barRef}
            open={window === "add"}
            onOpenChange={(next) => {
              if (adding) return;
              setAddError(null);
              setWindow(next ? "add" : null);
            }}
            icon={UserPlus}
            title="Add people"
            line="They get the same confirmation as somebody who signs up."
            trigger={
              <button
                type="button"
                aria-label="Add people"
                title="Add people"
                className={squareClasses}
              >
                <UserPlus size={18} aria-hidden="true" />
              </button>
            }
          >
            {(shut) => (
              <PeoplePicker
                already={loaded.map((person) => person.userId)}
                busy={adding}
                error={addError}
                onCancel={shut}
                onDone={(picked) => void addAll(picked)}
              />
            )}
          </SmallWindow>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={barMoreRef}
            aria-label="More for this list"
            title="More for this list"
            className={squareClasses}
          >
            <DotsThree size={20} weight="bold" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-60">
            {canAdd ? (
              <MenuAction
                icon={UploadSimple}
                label="Import a list (CSV)"
                onPick={() => setWindow("import")}
              />
            ) : null}
            {/* The file holds everybody, whatever the list shows. */}
            <DropdownMenuItem
              className="min-h-10 gap-2.5 font-semibold"
              render={
                <a href={workshopRegistrantsCsvUrl(workshopId)} download />
              }
            >
              <DownloadSimple size={17} aria-hidden="true" />
              Download everybody (CSV)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {people.isPending ? (
        <div
          aria-hidden="true"
          className="h-54 animate-pulse rounded-2xl bg-(--surface-strong) motion-reduce:animate-none"
        />
      ) : people.isError && !people.data ? (
        <LoadError
          compact
          subject="the people"
          error={people.error}
          onRetry={() => void people.refetch()}
          retrying={people.isFetching}
        />
      ) : (
        <div className={panelCardClasses}>
          <ul aria-label="People" className="m-0 list-none p-0">
            {rows.map((person) => (
              <li
                key={person.registrationId}
                className={`flex min-h-18 items-center gap-3 border-0 border-t px-3.5 first:border-t-0 ${panelLineClasses}`}
              >
                <StudentAvatar name={person.name} src={person.avatarUrl} />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-[0.9375rem] font-semibold text-(--text)">
                    {person.name}
                  </span>
                  <span className="truncate text-[0.84375rem] text-(--muted)">
                    {person.email ??
                      (person.username ? `@${person.username}` : "No email")}
                  </span>
                </span>
                <span className="shrink-0 text-[0.8125rem] text-(--muted)">
                  {wordOf(person, workshop, over)}
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    aria-label={`${person.name}: more`}
                    className="-mr-1.5 grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
                  >
                    <DotsThree size={20} weight="bold" aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-64">
                    {canManage ? (
                      <MenuAction
                        icon={Trash}
                        danger
                        label="Remove from the workshop"
                        onPick={() => setRemoves(person)}
                      />
                    ) : null}
                    <p className="m-0 px-2.5 py-2 text-[0.8125rem]/5 text-(--muted)">
                      {wayOf(person.source)},{" "}
                      {dayName(person.registeredAt, now)}.
                      {person.source === "order"
                        ? " Removing does not refund, that is done in Orders."
                        : ""}
                    </p>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
          {rows.length === 0 ? (
            <p className="m-0 px-3.5 py-5 text-sm text-(--muted)" role="status">
              {search || ways.selected.length > 0
                ? "Nobody fits this."
                : workshop.status === "draft"
                  ? "Nobody yet. Learners can come in once it is published."
                  : "Nobody has registered yet."}
            </p>
          ) : null}
          {left > 0 ? (
            <button
              type="button"
              disabled={people.isFetchingNextPage}
              onClick={showMore}
              className={`flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-none! border-0 border-t bg-transparent text-sm! font-semibold! text-(--text-secondary) hover:bg-(--hover) disabled:opacity-60 ${panelLineClasses}`}
            >
              {people.isFetchingNextPage
                ? "Loading…"
                : people.isFetchNextPageError
                  ? "Couldn't load more. Try again"
                  : `Show ${Math.min(left, FEW)} more`}
              <CaretDown size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}

      {canAdd ? (
        <SmallWindow
          anchor={barRef}
          open={window === "import"}
          onOpenChange={(next) => {
            setWindow(next ? "import" : null);
            if (!next) barMoreRef.current?.focus();
          }}
          icon={UploadSimple}
          title="Import a list"
          line="A CSV file with one person per row."
          trigger={noButton}
        >
          {(shut) => <WorkshopImport workshopId={workshopId} onClose={shut} />}
        </SmallWindow>
      ) : null}
      <SmallWindow
        anchor={barRef}
        open={removes !== null}
        onOpenChange={(next) => {
          if (!next) setRemoves(null);
        }}
        icon={Trash}
        danger
        title={`Remove ${removes?.name ?? "them"}?`}
        line={
          removes?.source === "order"
            ? "They are not told, and their money does not go back: refund it in Orders."
            : "They are not told. If you add them again, they get a new confirmation."
        }
        trigger={noButton}
      >
        {(shut) => (
          <WindowButtons
            no="Keep"
            yes={remove.isPending ? "Removing…" : "Remove"}
            danger
            disabled={remove.isPending}
            onNo={shut}
            onYes={() =>
              remove.mutate(
                { workshopId, userId: removes!.userId },
                {
                  onSuccess: () => {
                    say(`${removes!.name} removed.`);
                    setRemoves(null);
                  },
                  onError: (error) => {
                    setRemoves(null);
                    say(getApiError(error).message || "Couldn't remove them.");
                  },
                },
              )
            }
          />
        )}
      </SmallWindow>
    </>
  );
}
