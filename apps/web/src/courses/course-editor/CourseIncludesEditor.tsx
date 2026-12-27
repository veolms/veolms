import {
  createElement,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { DotsSixVerticalIcon as DotsSixVertical } from "@phosphor-icons/react/DotsSixVertical";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import {
  type CourseIncludeOption,
  COURSE_INCLUDE_DETAIL_MAX,
  COURSE_INCLUDE_ICONS,
  COURSE_INCLUDE_PALETTE,
  COURSE_INCLUDE_TEXT_MAX,
  DEFAULT_COURSE_INCLUDES,
  isReadyMadeIncludeTitle,
  MAX_COURSE_INCLUDE_OPTIONS,
  MAX_COURSE_INCLUDES,
  SUGGESTED_COURSE_INCLUDES,
  type CourseIncludeIcon,
  type CourseIncludePreset,
} from "@veolms/contracts";
import {
  COURSE_INCLUDE_ICON_GLYPHS,
  FALLBACK_INCLUDE_COLOR,
  courseIncludeGlyph,
  courseIncludeIconWeight,
  pickIncludeColor,
} from "../includes/courseIncludeIcons";
import {
  useCourseIncludeOptions,
  useCreateCourseIncludeOption,
  useDeleteCourseIncludeOption,
  useUpdateCourseIncludeOption,
} from "../../services/courses";
import { useCapabilities } from "../../services/authorization/authorization.queries";
import type { IncludeDraftItem } from "./editorLocalTypes";

export interface CourseIncludesEditorProps {
  items: IncludeDraftItem[];
  /** The words of the video line, as learners will see them. */
  videoWords: { title: string; detail: string };
  /**
   * The access line's title, from the course's access rule ("2 years of
   * access"); null while the course has none, when its stored words stand.
   */
  accessTitle: string | null;
  /** Reordering, saving or deleting: the list is held still meanwhile. */
  busy: boolean;
  isSaving: (id: string) => boolean;
  isDeleting: (id: string) => boolean;
  dragEnabledId: string | null;
  setDragEnabledId: (id: string | null) => void;
  onAdd: (preset?: Partial<CourseIncludePreset>) => void;
  onTextChange: (id: string, text: string) => void;
  onDetailChange: (id: string, detail: string) => void;
  /** A title or detail field lost focus: what changed is saved. */
  onCommit: (id: string) => void;
  onStyle: (
    id: string,
    style: { icon?: CourseIncludeIcon; color?: string },
  ) => void;
  /** Removes a line; `focusAfterUndo` puts focus back on it after Undo. */
  onDelete: (id: string, focusAfterUndo?: () => void) => void;
  /** A removed line that could not be put back automatically, ready to retry. */
  failedRestore?: {
    label: string;
    retrying: boolean;
    onRetry: () => void;
    onDismiss: () => void;
  } | null;
  onDragStart: (event: DragEvent, index: number, text: string) => void;
  onDragOver: (event: DragEvent, index: number) => void;
  onDragEnd: () => void;
}

/** The icon in its tinted square, as the learner card draws it. */
export function IncludeIconTile({
  icon,
  color,
  size = "md",
}: {
  icon: string | null | undefined;
  color: string | null | undefined;
  size?: "md" | "sm";
}) {
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--perk-tone)_15%,transparent)] text-(--perk-tone) ${
        size === "md" ? "size-11" : "size-8 rounded-lg"
      }`}
      style={
        { "--perk-tone": color || FALLBACK_INCLUDE_COLOR } as CSSProperties
      }
    >
      {createElement(courseIncludeGlyph(icon), {
        size: size === "md" ? 24 : 18,
        weight: courseIncludeIconWeight(icon),
        "aria-hidden": true,
      })}
    </span>
  );
}

/**
 * A line's words as learners see them: the video line is written from the
 * curriculum, the access line's title from the access rule.
 */
export function includeLineWords(
  item: IncludeDraftItem,
  videoWords: { title: string; detail: string },
  accessTitle: string | null,
): { title: string; detail: string | null | undefined } {
  if (item.kind === "video") return videoWords;
  if (item.kind === "access") {
    return { title: accessTitle ?? item.text, detail: item.detail };
  }
  return { title: item.text, detail: item.detail };
}

/**
 * The course's "This course includes" card, edited where it is shown: each
 * line drawn as learners see it (icon in its tinted square, title, a
 * quieter line), and opened for editing with a click: its words, its icon
 * and its colour. Above the lines are the options: the ready-made ones and
 * the creator's own (kept for all their courses, written with "Write your
 * own line"). One click on an option copies it into the course as a line;
 * a second click takes the line off. Lines can be reordered by their handle
 * and removed. The square behind an icon is always a tint of the icon's own
 * colour.
 */
export function CourseIncludesEditor({
  items,
  videoWords,
  accessTitle,
  busy,
  isSaving,
  isDeleting,
  dragEnabledId,
  setDragEnabledId,
  onAdd,
  onTextChange,
  onDetailChange,
  onCommit,
  onStyle,
  onDelete,
  failedRestore,
  onDragStart,
  onDragOver,
  onDragEnd,
}: CourseIncludesEditorProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  // The option being written ("new") or changed (its id), and its words.
  const [formFor, setFormFor] = useState<string | null>(null);
  const [draft, setDraft] = useState<OptionDraft>(EMPTY_OPTION);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Own options are for staff who can make courses (the routes ask for
  // course.create); others still pick the ready-made ones.
  const canOwnOptions = useCapabilities().can("course.create");
  const ownOptionsQuery = useCourseIncludeOptions({ enabled: canOwnOptions });
  const ownOptions = ownOptionsQuery.data?.items ?? [];
  const createOption = useCreateCourseIncludeOption();
  const updateOption = useUpdateCourseIncludeOption();
  const deleteOption = useDeleteCourseIncludeOption();
  const savingOption = createOption.isPending || updateOption.isPending;
  // While one option is being deleted, no other confirmation opens: its
  // result belongs to the option it was sent for.
  const deletingOption = deleteOption.isPending;
  const listRef = useRef<HTMLUListElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  // Removing a line takes its button away: focus goes to "Write your own
  // line" (or, when that is hidden or off, to a line left or the first
  // option that can be clicked), and back to the line's own button after
  // Undo.
  // A line taken off from its ready-made option keeps focus on that option.
  const removeLine = (id: string, keepFocus = false) => {
    onDelete(id, () =>
      listRef.current
        ?.querySelector<HTMLButtonElement>(
          `li[data-line-id="${CSS.escape(id)}"] button[aria-expanded]`,
        )
        ?.focus(),
    );
    if (!keepFocus) requestAnimationFrame(focusAfterRemoval);
  };
  const focusAfterRemoval = () => {
    const add = addRef.current;
    if (add && !add.disabled) {
      add.focus();
      return;
    }
    (
      listRef.current?.querySelector<HTMLButtonElement>(
        "button[aria-expanded]",
      ) ??
      pickerRef.current?.querySelector<HTMLButtonElement>(
        "button:not([disabled])",
      )
    )?.focus();
  };
  const full = items.length >= MAX_COURSE_INCLUDES;
  // The colour the next line gets (one no line uses), shown on the chips.
  const nextColor = pickIncludeColor(items.map((item) => item.color));

  // A custom line is the option of the same title.
  const lineTitled = (text: string) =>
    items.find(
      (item) =>
        item.kind === "custom" &&
        item.text.trim().toLowerCase() === text.trim().toLowerCase(),
    );
  const toggle = (line: IncludeDraftItem | undefined, add: () => void) => {
    if (line) {
      if (openId === line.id) setOpenId(null);
      removeLine(line.id, true);
    } else {
      add();
    }
  };
  const lineBusy = (line: IncludeDraftItem | undefined) =>
    line
      ? Boolean(line.isPendingCreation) ||
        isSaving(line.id) ||
        isDeleting(line.id)
      : false;

  const openForm = (option?: CourseIncludeOption) => {
    if (savingOption || deletingOption) return;
    setFormError(null);
    setConfirmDeleteId(null);
    setDeleteError(null);
    setFormFor(option?.id ?? "new");
    setDraft(
      option
        ? {
            text: option.text,
            detail: option.detail ?? "",
            icon: (option.icon as CourseIncludeIcon | null) ?? "check-circle",
            color: option.color ?? nextColor,
          }
        : { ...EMPTY_OPTION, color: nextColor },
    );
  };
  // Focus goes back to the button that opened the form: the option's own
  // Edit button, or "Write your own line". If that one is gone or off, to the
  // first option button that can be clicked.
  const closeForm = () => {
    const openedFrom = formFor;
    setFormFor(null);
    setFormError(null);
    requestAnimationFrame(() => {
      const opener =
        openedFrom && openedFrom !== "new"
          ? pickerRef.current?.querySelector<HTMLButtonElement>(
              `button[data-edit-option="${CSS.escape(openedFrom)}"]`,
            )
          : addRef.current;
      if (opener && !opener.disabled) {
        opener.focus();
        return;
      }
      pickerRef.current
        ?.querySelector<HTMLButtonElement>("button:not([disabled])")
        ?.focus();
    });
  };
  const saveForm = () => {
    const payload = {
      text: draft.text.trim(),
      detail: draft.detail.trim() || null,
      icon: draft.icon,
      color: draft.color,
    };
    if (!payload.text) {
      setFormError("Give the option a title.");
      return;
    }
    if (isReadyMadeIncludeTitle(payload.text)) {
      setFormError("That is already one of the ready-made options above.");
      return;
    }
    const done = {
      onSuccess: closeForm,
      onError: (error: { message: string }) => setFormError(error.message),
    };
    if (formFor === "new") createOption.mutate(payload, done);
    else if (formFor) updateOption.mutate({ optionId: formFor, payload }, done);
  };
  const ownFull = ownOptions.length >= MAX_COURSE_INCLUDE_OPTIONS;

  // Every ready-made line, the standard ones first, each with the card's
  // line it is (if picked). The video and access lines match by kind, the
  // others by title.
  const options = [
    ...DEFAULT_COURSE_INCLUDES,
    ...SUGGESTED_COURSE_INCLUDES,
  ].map((preset) => {
    const line = items.find((item) =>
      preset.kind === "custom"
        ? item.kind === "custom" &&
          item.text.trim().toLowerCase() === preset.text.toLowerCase()
        : item.kind === preset.kind,
    );
    const label =
      preset.kind === "video"
        ? "On-demand video"
        : preset.kind === "access"
          ? "Access period"
          : preset.text;
    const hint =
      preset.kind === "video"
        ? "Its words come from your curriculum"
        : preset.kind === "access"
          ? "Its words come from your access rules"
          : (preset.detail ?? preset.text);
    return { preset, line, label, hint };
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2.5">
        <div
          ref={pickerRef}
          role="group"
          aria-labelledby="course-includes-picker"
          className="flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span id="course-includes-picker" className={SUBHEAD}>
              Pick what this course includes
            </span>
            <span
              className="text-[calc(0.75rem*var(--le-scale,1))] text-(--muted)"
              aria-live="polite"
            >
              {full
                ? `All ${MAX_COURSE_INCLUDES} lines are used. Remove one to pick another.`
                : "One click adds it to this course. Click again to take it off."}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {options.map(({ preset, line, label, hint }) => (
              <OptionChip
                key={`${preset.kind}:${preset.text}`}
                label={label}
                hint={
                  !line && full
                    ? `All ${MAX_COURSE_INCLUDES} lines are used`
                    : hint
                }
                icon={line?.icon ?? preset.icon}
                color={line?.color ?? nextColor}
                picked={Boolean(line)}
                pending={lineBusy(line)}
                disabled={busy || lineBusy(line) || (!line && full)}
                // A ready-made option takes the free colour its chip shows.
                onClick={() =>
                  toggle(line, () => onAdd({ ...preset, color: undefined }))
                }
              />
            ))}
          </div>

          {canOwnOptions &&
          (ownOptions.length > 0 ||
            formFor === "new" ||
            ownOptionsQuery.isError) ? (
            <>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <span className={SUBHEAD}>Your own options</span>
                <span className="text-[calc(0.75rem*var(--le-scale,1))] text-(--muted)">
                  Kept for all your courses
                </span>
              </div>
              {ownOptionsQuery.isError ? (
                <p
                  role="alert"
                  className="m-0 flex flex-wrap items-center gap-2 text-[calc(0.78rem*var(--le-scale,1))] font-semibold text-red-500"
                >
                  Your own options could not be loaded.
                  <button
                    type="button"
                    disabled={ownOptionsQuery.isFetching}
                    onClick={() => void ownOptionsQuery.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center rounded-lg border-none bg-transparent px-2 text-[calc(0.78rem*var(--le-scale,1))] font-bold text-(--accent-ink,var(--accent)) max-sm:h-11 disabled:opacity-50"
                  >
                    Try again
                  </button>
                </p>
              ) : ownOptionsQuery.isSuccess && ownOptions.length === 0 ? (
                <p className="m-0 text-[calc(0.78rem*var(--le-scale,1))] text-(--muted)">
                  None yet. Write your own below; it stays here for every course
                  you make.
                </p>
              ) : ownOptions.length === 0 ? (
                <p className="m-0 text-[calc(0.78rem*var(--le-scale,1))] text-(--muted)">
                  Loading your own options…
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {ownOptions.map((option) => {
                    const line = lineTitled(option.text);
                    const confirming = confirmDeleteId === option.id;
                    return (
                      <span
                        key={option.id}
                        className="inline-flex max-w-full min-w-0 items-center gap-0.5"
                      >
                        <OptionChip
                          label={option.text}
                          hint={
                            !line && full
                              ? `All ${MAX_COURSE_INCLUDES} lines are used`
                              : (option.detail ?? option.text)
                          }
                          icon={line?.icon ?? option.icon}
                          color={line?.color ?? option.color ?? nextColor}
                          picked={Boolean(line)}
                          pending={lineBusy(line)}
                          disabled={busy || lineBusy(line) || (!line && full)}
                          onClick={() =>
                            toggle(line, () =>
                              onAdd({
                                kind: "custom",
                                text: option.text,
                                detail: option.detail,
                                icon:
                                  (option.icon as CourseIncludeIcon | null) ??
                                  undefined,
                                color: option.color ?? undefined,
                              }),
                            )
                          }
                        />
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              disabled={deleteOption.isPending}
                              onClick={() => {
                                setDeleteError(null);
                                deleteOption.mutate(option.id, {
                                  onSuccess: () => setConfirmDeleteId(null),
                                  onError: (error: { message: string }) =>
                                    setDeleteError(error.message),
                                });
                              }}
                              className="inline-flex h-8 cursor-pointer items-center rounded-lg border-none bg-red-500/12 px-2.5 text-[calc(0.78rem*var(--le-scale,1))] font-bold text-red-500 max-sm:h-11 disabled:opacity-50"
                            >
                              Delete option
                            </button>
                            <button
                              type="button"
                              disabled={deletingOption}
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setDeleteError(null);
                              }}
                              className="inline-flex h-8 cursor-pointer items-center rounded-lg border-none bg-transparent px-2 text-[calc(0.78rem*var(--le-scale,1))] font-semibold text-(--muted) max-sm:h-11 hover:text-(--text)"
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={savingOption || deletingOption}
                              onClick={() => openForm(option)}
                              data-edit-option={option.id}
                              aria-label={`Edit option ${option.text}`}
                              title="Edit option"
                              className={ICON_BUTTON}
                            >
                              <PencilSimple size={16} />
                            </button>
                            <button
                              type="button"
                              disabled={savingOption || deletingOption}
                              onClick={() => {
                                setDeleteError(null);
                                setConfirmDeleteId(option.id);
                              }}
                              aria-label={`Delete option ${option.text}`}
                              title="Delete option (courses using it keep their line)"
                              className={`${ICON_BUTTON} hover:bg-red-500/10 hover:text-red-500`}
                            >
                              <Trash size={16} />
                            </button>
                          </>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}
              {deleteError ? (
                <p
                  role="alert"
                  className="m-0 text-[calc(0.78rem*var(--le-scale,1))] font-semibold text-red-500"
                >
                  {deleteError}
                </p>
              ) : null}
            </>
          ) : null}
        </div>

        {formFor ? (
          <div className="rounded-xl border border-[color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color-mix(in_srgb,var(--accent)_5%,var(--surface))]">
            <p className="m-0 px-3.5 pt-3 text-[calc(0.875rem*var(--le-scale,1))] font-semibold text-(--text)">
              {formFor === "new" ? "New option" : "Edit option"} (for all your
              courses)
            </p>
            <IncludeLineEditor
              item={{
                id: "option-draft",
                kind: "custom",
                text: draft.text,
                detail: draft.detail,
                icon: draft.icon,
                color: draft.color,
              }}
              isVideo={false}
              accessTitle={null}
              disabled={savingOption}
              autoFocus
              freeColorAtOnce
              onTextChange={(text) => setDraft((d) => ({ ...d, text }))}
              onDetailChange={(detail) => setDraft((d) => ({ ...d, detail }))}
              onCommit={() => undefined}
              onStyle={(style) =>
                setDraft((d) => ({
                  ...d,
                  icon: style.icon ?? d.icon,
                  color: style.color ?? d.color,
                }))
              }
              error={formError}
              doneLabel={savingOption ? "Saving…" : "Save option"}
              onCancel={closeForm}
              onDone={saveForm}
            />
          </div>
        ) : !canOwnOptions ? null : (
          <button
            ref={addRef}
            type="button"
            disabled={busy || ownFull}
            onClick={() => openForm()}
            className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed whitespace-nowrap max-sm:h-11 border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_6%,var(--surface))] text-[calc(0.84rem*var(--le-scale,1))] font-bold text-(--accent-ink,var(--accent)) transition-colors hover:border-(--accent) hover:bg-[color-mix(in_srgb,var(--accent)_12%,var(--surface))] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={15} weight="bold" />
            {ownFull
              ? `At most ${MAX_COURSE_INCLUDE_OPTIONS} options of your own`
              : "Write your own line"}
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className={SUBHEAD}>Learners see on the course page</span>
          <span className="text-[calc(0.75rem*var(--le-scale,1))] text-(--muted)">
            {items.length} of {MAX_COURSE_INCLUDES}
          </span>
        </div>
        {failedRestore ? (
          <p
            role="alert"
            className="m-0 flex flex-wrap items-center gap-2 rounded-xl border border-red-500/25 bg-red-500/8 px-3 py-2 text-[calc(0.82rem*var(--le-scale,1))] font-semibold text-red-500"
          >
            <span>“{failedRestore.label}” could not be put back.</span>
            <button
              type="button"
              disabled={failedRestore.retrying || busy}
              onClick={failedRestore.onRetry}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border-none bg-transparent px-2 text-[calc(0.82rem*var(--le-scale,1))] font-bold text-(--accent-ink,var(--accent)) max-sm:h-11 disabled:opacity-50"
            >
              {failedRestore.retrying ? "Putting back…" : "Try again"}
            </button>
            <button
              type="button"
              disabled={failedRestore.retrying}
              onClick={failedRestore.onDismiss}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border-none bg-transparent px-2 text-[calc(0.82rem*var(--le-scale,1))] font-semibold text-(--muted) max-sm:h-11 hover:text-(--text) disabled:opacity-50"
            >
              Dismiss
            </button>
          </p>
        ) : null}
        <ul ref={listRef} className="m-0 flex list-none flex-col gap-2 p-0">
          {items.length === 0 ? (
            <li className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_14%,transparent)] p-5 text-center text-[calc(0.82rem*var(--le-scale,1))] text-(--muted)">
              Nothing picked yet. Pick from the options above, or write your
              own.
            </li>
          ) : null}
          {items.map((item, index) => {
            const open = openId === item.id;
            const pending =
              item.isPendingCreation ||
              isSaving(item.id) ||
              isDeleting(item.id);
            const isVideo = item.kind === "video";
            const isAccess = item.kind === "access";
            const { title, detail } = includeLineWords(
              item,
              videoWords,
              accessTitle,
            );
            return (
              <li
                key={item.id}
                data-line-id={item.id}
                draggable={!busy && !pending && dragEnabledId === item.id}
                onDragStart={(event) => onDragStart(event, index, title)}
                onDragOver={(event) => onDragOver(event, index)}
                onDragEnd={onDragEnd}
                className={`rounded-xl border transition-colors ${
                  open
                    ? "border-[color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color-mix(in_srgb,var(--accent)_5%,var(--surface))]"
                    : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_30%,var(--surface))] hover:border-[color-mix(in_srgb,var(--text)_16%,transparent)]"
                } ${pending ? "opacity-70" : ""}`}
              >
                <div className="flex items-center gap-1.5 p-1.5 pr-2">
                  <span
                    className={`flex shrink-0 items-center justify-center rounded-md p-1 text-(--muted) ${
                      busy || pending
                        ? "pointer-events-none opacity-30"
                        : "cursor-grab hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text) active:cursor-grabbing"
                    }`}
                    onMouseEnter={() => setDragEnabledId(item.id)}
                    onMouseLeave={() => setDragEnabledId(null)}
                    title="Drag to reorder"
                  >
                    <DotsSixVertical size={18} />
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : item.id)}
                    aria-expanded={open}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg border-none bg-transparent p-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
                  >
                    <IncludeIconTile
                      icon={item.icon}
                      color={item.color}
                      size="sm"
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
                        {title || "Untitled line"}
                      </span>
                      {detail ? (
                        <span className="text-[calc(0.78125rem*var(--le-scale,1))] leading-snug text-(--muted)">
                          {detail}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <span className="flex shrink-0 items-center gap-1">
                    {item.isPendingCreation ? (
                      <CircleNotch
                        size={16}
                        className="animate-spin text-(--accent-ink,var(--accent))"
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setOpenId(open ? null : item.id)}
                      className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-(--muted) transition-colors max-sm:size-11 hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text)"
                      aria-label={`Edit ${title}`}
                      title="Edit"
                    >
                      <PencilSimple size={16} />
                    </button>
                    <button
                      type="button"
                      disabled={busy || pending}
                      onClick={() => {
                        if (open) setOpenId(null);
                        removeLine(item.id);
                      }}
                      className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-(--muted) transition-colors max-sm:size-11 hover:bg-red-500/10 hover:text-red-500 disabled:pointer-events-none disabled:opacity-30"
                      aria-label={`Remove ${title}`}
                      title="Remove"
                    >
                      {isDeleting(item.id) ? (
                        <CircleNotch size={15} className="animate-spin" />
                      ) : (
                        <Trash size={16} />
                      )}
                    </button>
                  </span>
                </div>

                {open ? (
                  <IncludeLineEditor
                    item={item}
                    isVideo={isVideo}
                    accessTitle={isAccess ? (accessTitle ?? item.text) : null}
                    disabled={busy || Boolean(item.isPendingCreation)}
                    onTextChange={(text) => onTextChange(item.id, text)}
                    onDetailChange={(text) => onDetailChange(item.id, text)}
                    onCommit={() => onCommit(item.id)}
                    onStyle={(style) => onStyle(item.id, style)}
                    onDone={() => setOpenId(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

interface OptionDraft {
  text: string;
  detail: string;
  icon: CourseIncludeIcon;
  color: string;
}

const EMPTY_OPTION: OptionDraft = {
  text: "",
  detail: "",
  icon: "check-circle",
  color: FALLBACK_INCLUDE_COLOR,
};

const SUBHEAD =
  "text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--le-text-2)";

const ICON_BUTTON =
  "inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-(--muted) transition-colors max-sm:size-11 hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text)";

/** One option: one click puts it on the course, a second takes it off. */
function OptionChip({
  label,
  hint,
  icon,
  color,
  picked,
  pending,
  disabled,
  onClick,
}: {
  label: string;
  hint: string;
  icon: string | null | undefined;
  color: string | null | undefined;
  picked: boolean;
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      disabled={disabled}
      title={hint}
      onClick={onClick}
      className={`inline-flex max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border py-1.5 pr-2.5 pl-1.5 text-[calc(0.8rem*var(--le-scale,1))] font-semibold transition-colors max-sm:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-45 ${
        picked
          ? "border-[color-mix(in_srgb,var(--accent)_60%,transparent)] bg-[color-mix(in_srgb,var(--accent)_12%,var(--surface))] text-(--text) hover:bg-[color-mix(in_srgb,var(--accent)_18%,var(--surface))]"
          : "border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] text-(--text-secondary) hover:border-(--accent) hover:text-(--text)"
      }`}
    >
      <IncludeIconTile icon={icon} color={color} size="sm" />
      <span className="min-w-0 truncate">{label}</span>
      {pending ? (
        <CircleNotch
          size={14}
          className="shrink-0 animate-spin text-(--accent-ink,var(--accent))"
          aria-hidden
        />
      ) : picked ? (
        <Check
          size={14}
          weight="bold"
          className="shrink-0 text-(--accent-ink,var(--accent))"
          aria-hidden
        />
      ) : (
        <Plus
          size={13}
          weight="bold"
          className="shrink-0 text-(--muted)"
          aria-hidden
        />
      )}
    </button>
  );
}

/** The open line: its words, then its icon and its colour. */
function IncludeLineEditor({
  item,
  isVideo,
  accessTitle,
  disabled,
  onTextChange,
  onDetailChange,
  onCommit,
  onStyle,
  onDone,
  doneLabel = "Done",
  onCancel,
  error,
  autoFocus,
  freeColorAtOnce = false,
}: {
  item: IncludeDraftItem;
  isVideo: boolean;
  /** For the access line: its title, which the access rule writes. */
  accessTitle: string | null;
  disabled: boolean;
  onTextChange: (text: string) => void;
  onDetailChange: (text: string) => void;
  onCommit: () => void;
  onStyle: (style: { icon?: CourseIncludeIcon; color?: string }) => void;
  onDone: () => void;
  /** The finishing button's words ("Save option" for a creator's option). */
  doneLabel?: string;
  /** Shown as Cancel beside it when given. */
  onCancel?: () => void;
  error?: string | null;
  autoFocus?: boolean;
  /**
   * The free colour goes straight to onStyle: an option's draft sends
   * nothing until Save, so it must hold the colour last picked.
   */
  freeColorAtOnce?: boolean;
}) {
  const color = item.color || FALLBACK_INCLUDE_COLOR;
  // The free colour picker reports every step of a drag; only where it
  // comes to rest is saved.
  const colorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (colorTimer.current) clearTimeout(colorTimer.current);
    },
    [],
  );
  const pickFreeColor = (value: string) => {
    if (colorTimer.current) clearTimeout(colorTimer.current);
    if (freeColorAtOnce) {
      onStyle({ color: value });
      return;
    }
    colorTimer.current = setTimeout(() => onStyle({ color: value }), 350);
  };
  const fieldClasses =
    "w-full min-w-0 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] px-3 py-2 text-[calc(0.88rem*var(--le-scale,1))] text-(--text) outline-none transition-[border-color] focus:border-(--accent) disabled:opacity-60";
  const labelClasses =
    "text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--le-text-2)";
  return (
    <div className="flex flex-col gap-4 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3.5 pt-3.5 pb-4">
      {isVideo ? (
        <p className="m-0 rounded-lg bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-3 py-2 text-[calc(0.8rem*var(--le-scale,1))] text-(--muted)">
          This line is written from your curriculum (video length, sections and
          lessons), so it stays right as the course grows. Its icon and colour
          are yours.
        </p>
      ) : (
        <div className="grid gap-3 min-[900px]:grid-cols-2">
          {accessTitle !== null ? (
            <div className="flex flex-col gap-1.5">
              <span className={labelClasses}>Title</span>
              <p className="m-0 rounded-[10px] bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-3 py-2 text-[calc(0.84rem*var(--le-scale,1))] text-(--muted)">
                <span className="font-semibold text-(--text)">
                  {accessTitle}
                </span>
                {" · "}from the access duration in Access rules, so it always
                matches it.
              </p>
            </div>
          ) : (
            <label className="flex flex-col gap-1.5">
              <span className={labelClasses}>Title</span>
              <input
                type="text"
                value={item.text}
                disabled={disabled}
                autoFocus={autoFocus}
                maxLength={COURSE_INCLUDE_TEXT_MAX}
                onChange={(event) => onTextChange(event.target.value)}
                onBlur={onCommit}
                placeholder="e.g. Source code"
                className={fieldClasses}
              />
            </label>
          )}
          <label className="flex flex-col gap-1.5">
            <span className={labelClasses}>Line under it</span>
            <input
              type="text"
              value={item.detail ?? ""}
              disabled={disabled}
              maxLength={COURSE_INCLUDE_DETAIL_MAX}
              onChange={(event) => onDetailChange(event.target.value)}
              onBlur={onCommit}
              placeholder="Optional, e.g. Every project's code"
              className={fieldClasses}
            />
          </label>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className={labelClasses}>Icon</span>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1.5 max-sm:grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))]">
          {COURSE_INCLUDE_ICONS.map((key) => {
            const Glyph = COURSE_INCLUDE_ICON_GLYPHS[key];
            const selected = item.icon === key;
            return (
              <button
                key={key}
                type="button"
                disabled={disabled}
                onClick={() => onStyle({ icon: key })}
                aria-label={key.replace(/-/gu, " ")}
                aria-pressed={selected}
                title={key.replace(/-/gu, " ")}
                className={`grid aspect-square cursor-pointer place-items-center rounded-lg border transition-colors disabled:opacity-50 ${
                  selected
                    ? "border-(--perk-tone) bg-[color-mix(in_srgb,var(--perk-tone)_15%,transparent)] text-(--perk-tone)"
                    : "border-transparent bg-[color-mix(in_srgb,var(--text)_5%,transparent)] text-(--text-secondary) hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:text-(--text)"
                }`}
                style={{ "--perk-tone": color } as CSSProperties}
              >
                <Glyph size={20} weight={courseIncludeIconWeight(key)} />
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className={labelClasses}>Colour</span>
        <div className="flex flex-wrap items-center gap-2">
          {COURSE_INCLUDE_PALETTE.map((swatch) => {
            const selected = color.toLowerCase() === swatch;
            return (
              <button
                key={swatch}
                type="button"
                disabled={disabled}
                onClick={() => onStyle({ color: swatch })}
                aria-label={`Colour ${swatch}`}
                aria-pressed={selected}
                className={`size-7 cursor-pointer rounded-full border-2 transition-transform hover:scale-110 disabled:opacity-50 max-sm:size-11 ${
                  selected ? "border-(--text)" : "border-transparent"
                }`}
                style={{ backgroundColor: swatch }}
              />
            );
          })}
          <label
            className="relative inline-flex size-7 max-sm:size-11 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 border-dashed border-[color-mix(in_srgb,var(--text)_30%,transparent)] text-(--muted) hover:text-(--text)"
            title="Pick any colour"
          >
            <Plus size={13} weight="bold" />
            <input
              type="color"
              value={color}
              disabled={disabled}
              onChange={(event) => pickFreeColor(event.target.value)}
              className="absolute inset-0 cursor-pointer opacity-0"
              aria-label="Pick any colour"
            />
          </label>
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="m-0 text-[calc(0.8rem*var(--le-scale,1))] font-semibold text-red-500"
        >
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {onCancel ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onCancel}
            className="inline-flex h-8 cursor-pointer items-center rounded-lg border-none bg-transparent px-3 text-[calc(0.8rem*var(--le-scale,1))] font-semibold text-(--muted) max-sm:h-11 hover:text-(--text)"
          >
            Cancel
          </button>
        ) : null}
        <button
          type="button"
          disabled={disabled}
          onClick={onDone}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border-none bg-(--accent) px-3.5 whitespace-nowrap max-sm:h-11 text-[calc(0.8rem*var(--le-scale,1))] font-bold text-(--on-accent)"
        >
          <Check size={14} weight="bold" />
          {doneLabel}
        </button>
      </div>
    </div>
  );
}
