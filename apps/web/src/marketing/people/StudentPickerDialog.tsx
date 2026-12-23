import {
  MARKETING_PICKED_MAX,
  type MarketingAudience,
} from "@veolms/contracts";
import { UsersThreeIcon as People } from "@phosphor-icons/react/UsersThree";
import { useState } from "react";

import { CheckboxIndicator } from "../../components/Checkbox";
import {
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { FilterChips } from "../../components/FilterChips";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { cn } from "../../lib/utils";
import {
  useMarketingAudienceOptions,
  useMarketingAudiencePreview,
} from "../../services/marketing";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { ThemedSelect } from "../../ThemedSelect";
import { formatCount, type MarketingChannel } from "../marketingHelpers";
import { divideClass, dividerClass } from "../marketingUi";
import { RowsSkeleton } from "../MarketingSkeletons";
import { SearchField } from "../SearchField";
import { LEFT_OUT_WORDS } from "./peopleWords";

type Show = "students" | "picked";

/** Tick students one by one: search them all, or those of one course. */
export function StudentPickerDialog({
  channel,
  title,
  description,
  value,
  onClose,
  onSave,
}: {
  channel: MarketingChannel;
  title: string;
  description: string;
  value: readonly string[];
  onClose: () => void;
  onSave: (userIds: string[]) => void;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(value),
  );
  const [show, setShow] = useState<Show>("students");
  const [courseId, setCourseId] = useState("");
  const [search, setSearch] = useState("");
  const courses = useMarketingAudienceOptions().data?.courses ?? [];
  // What was picked when its tab was opened: unticking keeps the row there.
  const [reviewing, setReviewing] = useState<readonly string[]>([]);

  const audience: MarketingAudience =
    show === "picked"
      ? {
          segment: { type: "none" },
          excludeCourseIds: [],
          userIds: [...reviewing],
        }
      : {
          segment: courseId
            ? { type: "bought", courseIds: [courseId] }
            : { type: "all" },
          excludeCourseIds: [],
        };
  const list = useMarketingAudiencePreview(channel, {
    audience,
    show: "everyone",
    search: search || undefined,
  });
  const people = (
    list.data?.pages.flatMap((page) => page.people) ?? []
  ).flatMap((person) =>
    person.userId ? [{ ...person, userId: person.userId }] : [],
  );
  const full = picked.size >= MARKETING_PICKED_MAX;
  const toggle = (userId: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(userId)) next.add(userId);
      return next;
    });

  return (
    <ConfirmActionModal
      id="pick-students"
      size="wide"
      isOpen
      onClose={onClose}
      onConfirm={() => onSave([...picked])}
      icon={People}
      title={title}
      description={description}
      cancelLabel="Cancel"
      confirmLabel={picked.size ? `Choose ${formatCount(picked.size)}` : "Done"}
      pendingLabel=""
    >
      <FilterChips<Show>
        ariaLabel="Show"
        value={show}
        onChange={(next) => {
          if (next === "picked") setReviewing([...picked]);
          setShow(next);
        }}
        items={[
          { id: "students", label: "Students" },
          { id: "picked", label: `Picked ${formatCount(picked.size)}` },
        ]}
      />
      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchField
          label="Search students"
          value={search}
          onSearch={setSearch}
          className="flex-none sm:flex-1"
        />
        {show === "students" ? (
          <div className={cn(filterControlClasses, "sm:w-60 sm:shrink-0")}>
            <ThemedSelect
              value={courseId}
              onValueChange={setCourseId}
              options={[
                ["", "All courses"],
                ...courses.map((course) => [course.id, course.title] as const),
              ]}
              searchable={courses.length > 8}
              searchPlaceholder="Search courses"
              ariaLabel="Course"
              triggerClassName={`${filterSelectTriggerClasses} w-full`}
            />
          </div>
        ) : null}
      </div>
      <ul
        aria-label="Students"
        aria-busy={list.isPlaceholderData}
        className={cn(
          "m-0 h-[44dvh] list-none overflow-y-auto overscroll-contain rounded-xl border p-0",
          dividerClass,
          divideClass,
        )}
      >
        {people.map((person) => {
          const isPicked = picked.has(person.userId);
          return (
            <li key={person.userId}>
              <label
                className={cn(
                  "relative flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-(--hover) has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-(--accent)",
                  full && !isPicked && "cursor-not-allowed opacity-55",
                )}
              >
                <input
                  type="checkbox"
                  checked={isPicked}
                  disabled={full && !isPicked}
                  onChange={() => toggle(person.userId)}
                  className="sr-only"
                />
                <CheckboxIndicator checked={isPicked} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-(--text)">
                    {person.name}
                  </span>
                  <span className="block truncate text-xs text-(--muted)">
                    {[
                      person.contact,
                      person.leftOut ? LEFT_OUT_WORDS[person.leftOut] : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
        {list.hasNextPage ? (
          <li>
            <InfiniteListEnd
              hasNextPage
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="students"
              loading={
                <RowsSkeleton
                  label="Loading more students"
                  rows={2}
                  rowClassName="px-3 py-2"
                />
              }
            />
          </li>
        ) : list.isPending ? (
          <li>
            <RowsSkeleton label="Loading students" rowClassName="px-3 py-2" />
          </li>
        ) : people.length === 0 ? (
          <li className="px-3 py-8 text-center text-[13px] text-(--muted)">
            {list.isError ? "The students couldn’t load." : "Nobody here."}
          </li>
        ) : null}
      </ul>
      {full ? (
        <p role="status" className="m-0 text-[13px] text-(--muted)">
          You can pick up to {formatCount(MARKETING_PICKED_MAX)}. For more, pick
          their course instead.
        </p>
      ) : null}
    </ConfirmActionModal>
  );
}
