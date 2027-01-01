import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { TASK_TITLE_MAX_CHARS, type TaskPriority } from "@veolms/contracts";
import { useIsMutating } from "@tanstack/react-query";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import {
  escapeCloses,
  SidePanelHeader,
  useSidePanel,
} from "../components/SidePanel";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { readKept, writeKept } from "../learning/keptWriting";
import { holdPageReloadWhile } from "../lib/chunk-reload";
import { accountScopedStorageKey } from "../store/accountScopedStorage";
import { authStore, useAuthStore } from "../store/auth.store";
import {
  taskCreateKey,
  useCreateTask,
  tasksService,
  useTaskTeam,
} from "../services/tasks";
import { SupportComposer } from "../support/SupportComposer";
import { dropKeptDraft, useSupportDraft } from "../support/useSupportDraft";
import { focusNewTaskButton } from "./useListKeyboard";
import { dueLabel, TASK_PRIORITIES, TaskPriorityIcon } from "./taskCatalog";
import {
  dueMenu,
  NOBODY,
  PersonFace,
  personMenu,
  priorityMenu,
} from "./taskFields";
import { TaskMenu } from "./TaskMenu";
import {
  taskFieldClasses,
  taskLabelClasses,
  taskQuietClasses,
  taskRestingClasses,
  taskSendClasses,
} from "./taskPageStyles";

interface Choices {
  title: string;
  /** Left alone, the maker has it. */
  assignee?: string;
  priority: TaskPriority;
  dueOn: string | null;
}

const EMPTY: Choices = { title: "", priority: "medium", dueOn: null };
/** Kept in the tab, per account: closing and a reload keep what was filled in
 * (the details in the draft; files only until a reload). */
const choicesKey = (accountId: string) =>
  accountScopedStorageKey(accountId, "task-new-choices");
const isChoices = (value: unknown): value is Choices =>
  typeof value === "object" &&
  value !== null &&
  "title" in value &&
  typeof value.title === "string" &&
  "priority" in value &&
  typeof value.priority === "string" &&
  value.priority in TASK_PRIORITIES &&
  "dueOn" in value;
// Files do not survive a reload: the app does not reload itself over a task.
holdPageReloadWhile(() => {
  const account = authStore.getState().user?.id;
  return Boolean(
    account && readKept(choicesKey(account), isChoices)?.title.trim(),
  );
});
/** The form now open, to be emptied once what it shows is made. */
const openForms = new Map<string, (keepChoices: boolean) => void>();

const pickButtonClasses = `${taskFieldClasses} flex cursor-pointer items-center gap-2.5 text-left hover:bg-(--hover)`;

const pickButton = (
  label: string,
  value: ReactNode,
  resting: true | undefined,
) => (
  <button
    type="button"
    aria-label={label}
    aria-disabled={resting}
    className={`${pickButtonClasses} ${taskRestingClasses}`}
  >
    {value}
    <CaretDown
      size={13}
      aria-hidden="true"
      className="ml-auto shrink-0 text-(--muted)"
    />
  </button>
);

/** Make a task, in the side panel: a title, what is needed (with files), who has it, when it is due. */
export function NewTaskForm({
  onCreated,
  onMade,
}: {
  onCreated: (taskId: string) => void;
  /** What the page says about it: "Task created", "Task given to Rohan". */
  onMade: (said: string) => void;
}) {
  const { close } = useSidePanel();
  const phone = useSidePanelVariant() === "phone";
  const viewerId = useAuthStore((state) => state.user?.id) ?? "";
  const team = useTaskTeam();
  const create = useCreateTask();
  // Also a send made by this form before it was closed and opened again.
  const sending = useIsMutating({ mutationKey: taskCreateKey(viewerId) }) > 0;
  const resting = sending || undefined;
  const draftKey = accountScopedStorageKey(viewerId, "task-new");
  const draft = useSupportDraft("", tasksService.uploadAttachment, draftKey);
  const [choices, setChoices] = useState(
    () => readKept(choicesKey(viewerId), isChoices) ?? EMPTY,
  );
  useEffect(() => {
    writeKept(choicesKey(viewerId), choices);
  }, [viewerId, choices]);
  const { reset } = draft;
  useEffect(() => {
    openForms.set(viewerId, (keepChoices) => {
      reset();
      setChoices((current) =>
        keepChoices ? { ...current, title: "" } : EMPTY,
      );
    });
    return () => void openForms.delete(viewerId);
  }, [viewerId, reset]);
  const set = (change: Partial<Choices>) =>
    setChoices((current) => ({ ...current, ...change }));
  const [another, setAnother] = useState(false);
  const [missing, setMissing] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  /** Pressed twice in one instant, before `sending` shows, still makes one task. */
  const pressed = useRef(false);

  const { title, priority, dueOn } = choices;
  const assignee = choices.assignee ?? viewerId;
  const people = team.data?.people ?? [];
  const chosen = people.find((person) => person.id === assignee) ?? null;
  const assigneeName =
    assignee === NOBODY
      ? "Nobody yet"
      : assignee === viewerId
        ? "Myself"
        : (chosen?.name ?? "Someone");

  const submit = () => {
    if (!title.trim()) {
      setMissing(true);
      titleRef.current?.focus();
      return;
    }
    if (draft.uploading || draft.failed || sending || pressed.current) return;
    pressed.current = true;
    // The details box rests next: the focus waits on the button.
    sendRef.current?.focus();
    const request = create.mutateAsync(
      {
        title: title.trim(),
        ...(draft.hasText ? { description: draft.draft.markdown } : {}),
        assigneeId: assignee === NOBODY ? null : assignee,
        dueOn,
        priority,
        ...(draft.attachmentIds.length
          ? { attachmentIds: draft.attachmentIds }
          : {}),
      },
      {
        // Not heard once the form has closed.
        onSuccess: ({ task }) => {
          onMade(
            chosen && assignee !== viewerId
              ? `Task given to ${chosen.name.split(" ")[0]}`
              : "Task created",
          );
          if (another) {
            titleRef.current?.focus();
            return;
          }
          onCreated(task.id);
        },
      },
    );
    // Made: the one draft goes, wherever it is by now. Refused: it stays.
    request
      .then(
        () => {
          writeKept(choicesKey(viewerId), null);
          const empty = openForms.get(viewerId);
          if (empty) empty(another);
          else dropKeptDraft(draftKey);
        },
        () => {},
      )
      .finally(() => {
        pressed.current = false;
      });
  };
  const submitShortcut = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    submit();
  };

  return (
    <>
      <SidePanelHeader
        title={<b className="text-sm font-bold text-(--text)">New task</b>}
      />
      <form
        {...escapeCloses}
        aria-busy={sending}
        noValidate
        onKeyDownCapture={submitShortcut}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="@container flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-5 max-sm:p-4">
          <label className="flex flex-col gap-1.5">
            <span className="flex items-baseline justify-between gap-3">
              <span className={taskLabelClasses}>Title</span>
              {missing && !title.trim() ? (
                <span
                  role="alert"
                  className="text-xs font-semibold text-rose-500"
                >
                  Write a title first
                </span>
              ) : null}
            </span>
            <input
              ref={titleRef}
              autoFocus
              value={title}
              onChange={(event) => set({ title: event.target.value })}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.ctrlKey || event.metaKey)
                  return;
                event.preventDefault();
                detailsRef.current
                  ?.querySelector<HTMLElement>(
                    "textarea, [contenteditable=true]",
                  )
                  ?.focus();
              }}
              aria-invalid={missing && !title.trim()}
              readOnly={sending}
              aria-disabled={resting}
              maxLength={TASK_TITLE_MAX_CHARS}
              placeholder="What needs doing?"
              className={`${taskFieldClasses} ${taskRestingClasses}`}
            />
          </label>
          <div
            ref={detailsRef}
            inert={sending}
            className="flex flex-col gap-1.5 inert:opacity-55 inert:transition-opacity inert:delay-300"
          >
            <span className={taskLabelClasses}>Details and files</span>
            <SupportComposer
              state={draft}
              documentId="task-new"
              label="Task details"
              placeholder={
                phone
                  ? "What is needed, a link, a photo"
                  : "What is needed, a link, or drop a file here"
              }
              minHeightClassName="[--discussion-editor-auto-grow-min-height:6rem]!"
              className="bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]!"
              allowFormatting={false}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className={taskLabelClasses}>Assign to</span>
            <TaskMenu
              {...personMenu(people, viewerId)}
              searchable
              value={assignee}
              onPick={(id) => set({ assignee: id })}
              trigger={pickButton(
                `Assign to: ${assigneeName}`,
                <>
                  <PersonFace person={chosen} size={22} />
                  <span className="truncate">{assigneeName}</span>
                </>,
                resting,
              )}
            />
          </div>
          <div className="grid gap-3 @xs:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className={taskLabelClasses}>Due</span>
              <TaskMenu
                {...dueMenu(dueOn)}
                onPick={(next) => set({ dueOn: next === NOBODY ? null : next })}
                day={{
                  value: dueOn ?? "",
                  onPick: (next) => set({ dueOn: next }),
                }}
                trigger={pickButton(
                  `Due: ${dueOn ? dueLabel(dueOn) : "No due day"}`,
                  <>
                    <CalendarBlank
                      size={17}
                      aria-hidden="true"
                      className="shrink-0 text-emerald-500"
                    />
                    <span className="truncate">
                      {dueOn ? dueLabel(dueOn) : "No due day"}
                    </span>
                  </>,
                  resting,
                )}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className={taskLabelClasses}>Priority</span>
              <TaskMenu
                {...priorityMenu}
                value={priority}
                onPick={(next) => set({ priority: next })}
                trigger={pickButton(
                  `Priority: ${TASK_PRIORITIES[priority].label}`,
                  <>
                    <TaskPriorityIcon priority={priority} />
                    {TASK_PRIORITIES[priority].label}
                  </>,
                  resting,
                )}
              />
            </div>
          </div>
          {create.error ? (
            <p role="alert" className="m-0 text-xs font-medium text-rose-500">
              {create.error.message}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2 border-t border-(--border) p-4 max-[350px]:gap-1 max-[350px]:px-3">
          <label className="mr-auto flex min-h-10 min-w-0 cursor-pointer items-center gap-2 text-[0.8125rem] leading-4 text-(--text-secondary)">
            <input
              type="checkbox"
              role="switch"
              checked={another}
              aria-disabled={resting}
              onChange={(event) => {
                if (!sending) setAnother(event.target.checked);
              }}
              className="aria-disabled:cursor-progress aria-disabled:opacity-55 relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-white before:transition-transform checked:bg-(--accent) checked:before:translate-x-4 checked:before:bg-(--on-accent)"
            />
            Add another
          </label>
          <button
            type="button"
            aria-disabled={resting}
            className={`${taskQuietClasses} ${taskRestingClasses} bg-transparent! px-2.5! ring-0!`}
            onClick={() => {
              if (sending) return;
              writeKept(choicesKey(viewerId), null);
              draft.reset();
              close();
              focusNewTaskButton();
            }}
          >
            Cancel
          </button>
          <button
            ref={sendRef}
            type="submit"
            aria-disabled={resting}
            className={`${taskSendClasses} ${taskRestingClasses} w-34 justify-center px-2! max-[350px]:w-30`}
            disabled={draft.uploading || draft.failed}
          >
            <span className="truncate">
              {chosen && assignee !== viewerId
                ? `Give to ${chosen.name.split(" ")[0]}`
                : "Create task"}
            </span>
          </button>
        </div>
      </form>
    </>
  );
}
