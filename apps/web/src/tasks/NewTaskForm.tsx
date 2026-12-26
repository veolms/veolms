import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { TASK_TITLE_MAX_CHARS, type TaskPriority } from "@veolms/contracts";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { SidePanelHeader, useSidePanel } from "../components/SidePanel";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { useAuthStore } from "../store/auth.store";
import { useCreateTask, tasksService, useTaskTeam } from "../services/tasks";
import { SupportComposer } from "../support/SupportComposer";
import { useSupportDraft } from "../support/useSupportDraft";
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
  taskSendClasses,
} from "./taskStyles";

interface Choices {
  title: string;
  /** Left alone, the maker has it. */
  assignee?: string;
  priority: TaskPriority;
  dueOn: string | null;
}

const EMPTY: Choices = { title: "", priority: "medium", dueOn: null };
/** Closing the panel keeps what was filled in (files and details in the draft). */
const kept = new Map<string, Choices>();
/** The form now open, to be told that an earlier one's send was refused. */
const openForms = new Map<string, (refused: Choices) => void>();

const pickButtonClasses = `${taskFieldClasses} flex cursor-pointer items-center gap-2.5 text-left hover:bg-(--hover)`;

const pickButton = (label: string, value: ReactNode) => (
  <button type="button" aria-label={label} className={pickButtonClasses}>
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
  /** Made with "Add another" on: the form stays. */
  onMade: (taskId: string) => void;
}) {
  const { close } = useSidePanel();
  const phone = useSidePanelVariant() === "phone";
  const viewerId = useAuthStore((state) => state.user?.id) ?? "";
  const team = useTaskTeam();
  const create = useCreateTask();
  const draft = useSupportDraft(
    "",
    tasksService.uploadAttachment,
    `${viewerId}:task-new`,
  );
  const [choices, setChoices] = useState(() => kept.get(viewerId) ?? EMPTY);
  useEffect(() => {
    kept.set(viewerId, choices);
  }, [viewerId, choices]);
  useEffect(() => {
    openForms.set(viewerId, (refused) =>
      setChoices((current) => (current.title ? current : refused)),
    );
    return () => void openForms.delete(viewerId);
  }, [viewerId]);
  const set = (change: Partial<Choices>) =>
    setChoices((current) => ({ ...current, ...change }));
  const [another, setAnother] = useState(false);
  const [missing, setMissing] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);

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
    if (draft.uploading || draft.failed || create.isPending) return;
    // Closed before the answer, the form must not offer it to be sent again.
    const sent = choices;
    kept.delete(viewerId);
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
          if (another) {
            set({ title: "" });
            onMade(task.id);
            titleRef.current?.focus();
            return;
          }
          kept.delete(viewerId);
          onCreated(task.id);
        },
      },
    );
    // Empties the details and files once made, also after the form has closed.
    draft.clearOnceSent(request);
    request.catch(() => {
      const open = openForms.get(viewerId);
      if (open) open(sent);
      else if (!kept.get(viewerId)?.title) kept.set(viewerId, sent);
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
      <SidePanelHeader title="New task" />
      <form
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
              maxLength={TASK_TITLE_MAX_CHARS}
              placeholder="What needs doing?"
              className={taskFieldClasses}
            />
          </label>
          <div ref={detailsRef} className="flex flex-col gap-1.5">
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
              className="bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))]!"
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
              onChange={(event) => setAnother(event.target.checked)}
              className="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-[color-mix(in_srgb,var(--text)_22%,transparent)] transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-white before:transition-transform checked:bg-(--accent) checked:before:translate-x-4 checked:before:bg-(--on-accent)"
            />
            Add another
          </label>
          <button
            type="button"
            className={`${taskQuietClasses} bg-transparent! px-2.5! ring-0!`}
            onClick={() => {
              kept.delete(viewerId);
              draft.reset();
              close();
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            className={`${taskSendClasses} w-34 justify-center px-2! max-[350px]:w-30`}
            disabled={draft.uploading || draft.failed || create.isPending}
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
