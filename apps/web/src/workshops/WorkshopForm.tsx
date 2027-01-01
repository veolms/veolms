import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { ImageIcon as Image } from "@phosphor-icons/react/Image";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { XIcon as X } from "@phosphor-icons/react/X";
import {
  WORKSHOP_DEFAULT_CURRENCY,
  WORKSHOP_DEFAULT_TIME_ZONE,
  type UpdateWorkshopRequest,
  type WorkshopAdmin,
} from "@veolms/contracts";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "../components/Button";
import {
  escapeCloses,
  SidePanelHeader,
  UnsavedPanelGuard,
  useSidePanel,
} from "../components/SidePanel";
import { getApiError } from "../lib/api-error";
import { holdPageReload } from "../lib/chunk-reload";
import { CourseThumb } from "../orders/CourseThumb";
import { QuizRichTextField } from "../quizzes/QuizRichTextField";
import { useMyCourses } from "../services/courses";
import { useTeamMembers } from "../services/team";
import {
  useCreateWorkshop,
  useUpdateWorkshop,
  useWorkshopAdmin,
} from "../services/workshops";
import { askFirst } from "../shell/askFirst";
import { useAuthStore } from "../store/auth.store";
import { StudentAvatar } from "../students/StudentAvatar";
import { taskFieldClasses } from "../tasks/taskPageStyles";
import { ThemedSelect } from "../ThemedSelect";
import { useKeptForm } from "./keptForm";
import { useStaysOpen } from "./useStaysOpen";
import {
  FieldError,
  fieldLabelClasses,
  panelLineClasses,
  PictureField,
  stopPicture,
  SwitchLine,
  WindowButtons,
  type SayDone,
} from "./LivePanelParts";
import { WorkshopDaysField } from "./WorkshopDaysField";
import {
  changedRequest,
  emptyWorkshop,
  rebaseValues,
  sameValues,
  valuesOf,
  workshopRequest,
  type WorkshopProblem,
  type WorkshopValues,
} from "./workshopFormValues";
import { browserTimeZone, selectTriggerClass } from "./workshopHelpers";
import {
  describeWaitingChange,
  learnersStillSee,
  sameSessions,
} from "./workshopWaitingChange";

/** Folded away with the rare things. */
const UNDER_MORE: readonly string[] = ["price", "seats", "links"];

/** Puts back what a save changed; none when a day went, with its recording. */
function undoOf(
  before: WorkshopAdmin,
  changed: UpdateWorkshopRequest,
  saved: WorkshopAdmin,
): UpdateWorkshopRequest | null {
  if (
    changed.sessions &&
    before.sessions.some(({ id }) => !saved.sessions.some((s) => s.id === id))
  )
    return null;
  const was = workshopRequest(valuesOf(before));
  if ("field" in was) return null;
  const { sessionsBefore: _read, ...parts } = changed;
  return {
    ...(Object.fromEntries(
      Object.keys(parts).map((key) => [key, was[key as keyof typeof was]]),
    ) as UpdateWorkshopRequest),
    // The form drops the limit of one without a price.
    ...("capacity" in changed ? { capacity: before.capacity } : {}),
    // The form only knows the default one.
    ...("currency" in changed ? { currency: before.currency } : {}),
    ...(changed.sessions ? { sessionsBefore: saved.sessions } : {}),
  };
}

/**
 * A workshop's form, in the side panel: a new one or an open one. Nothing is
 * saved before its button is pressed. A new one is kept when the panel
 * closes; a change asks before it is lost. Both survive a reload.
 */
export function WorkshopForm({
  workshop,
  uploading = false,
  say,
  onSaved,
  onCancel,
}: {
  /** The one to change; none makes a new one. */
  workshop: WorkshopAdmin | null;
  /** A recording of it is on its way: leaving the panel stops it. */
  uploading?: boolean;
  say: SayDone;
  onSaved: (workshop: WorkshopAdmin) => void;
  onCancel: () => void;
}) {
  const { close } = useSidePanel();
  const user = useAuthStore((state) => state.user);
  const zone =
    browserTimeZone() === "UTC"
      ? WORKSHOP_DEFAULT_TIME_ZONE
      : browserTimeZone();
  const server = useMemo(
    () => (workshop ? valuesOf(workshop) : null),
    [workshop],
  );
  const { values, set, drop, send } = useKeptForm(
    workshop ? `workshop-${workshop.id}` : "workshop",
    () => {
      const start = server ?? emptyWorkshop(zone);
      // What it was when the typing began, to know what was changed.
      return { base: start, now: start };
    },
    { untilClosed: Boolean(workshop) },
  );
  const { base, now: form } = values;
  // Someone else saved meanwhile: only what was changed here stays different.
  useEffect(() => {
    if (server && !sameValues(base, server))
      set({ base: server, now: rebaseValues(base, form, server) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server]);

  const [problem, setProblem] = useState<WorkshopProblem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const leavesRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const { staysOpen, leaveCounts } = useStaysOpen();
  const change = (next: Partial<WorkshopValues>) => {
    setProblem(null);
    setError(null);
    // A picture arrives long after it was picked: what was typed stays.
    set((current) => ({ now: { ...current.now, ...next } }));
  };

  const create = useCreateWorkshop();
  const update = useUpdateWorkshop();
  const { refetch } = useWorkshopAdmin(workshop?.id ?? null);
  const courses = useMyCourses().data?.courses ?? [];
  const pictureOf = (courseId: string) => {
    const url = courses.find(({ id }) => id === courseId)?.thumbnailUrl;
    return url ? new URL(url, window.location.origin).href : null;
  };
  const team = useTeamMembers("");
  // The list of hosts searches what is loaded, so it needs the whole team.
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = team;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isError, isFetchingNextPage]);

  const me = {
    id: user?.id ?? "",
    name: "You",
    fullName: user?.displayName || user?.username || "You",
    avatarUrl: user?.avatarDataUrl ?? null,
  };
  const hosts = new Map([[me.id, me]]);
  if (workshop && workshop.host.userId !== me.id)
    hosts.set(workshop.host.userId, {
      id: workshop.host.userId,
      name: workshop.host.name,
      fullName: workshop.host.name,
      avatarUrl: workshop.host.avatarUrl,
    });
  for (const { userId, name, email, avatarUrl } of (
    team.data?.pages ?? []
  ).flatMap((page) => page.members))
    if (userId && !hosts.has(userId))
      hosts.set(userId, {
        id: userId,
        name: name ?? email,
        fullName: name ?? email,
        avatarUrl,
      });
  const host = hosts.get(form.hostUserId) ?? me;

  const dirty = !sameValues(base, form);
  const published = workshop?.status === "published";
  const waiting =
    published &&
    describeWaitingChange({
      saved: base,
      now: form,
      priceApplies: !form.courseId,
      currency: workshop.currency ?? WORKSHOP_DEFAULT_CURRENCY,
      invited: workshop.invitedCount,
    });
  const tells = waiting ? waiting.tells : 0;

  const submit = async () => {
    const request = workshopRequest(form, workshop && base);
    if ("field" in request) {
      setProblem(request);
      if (UNDER_MORE.includes(request.field)) setMore(true);
      window.requestAnimationFrame(() => {
        const field = formRef.current?.querySelector<HTMLElement>(
          `[data-field="${CSS.escape(request.field)}"]`,
        );
        field?.scrollIntoView({ block: "center" });
        field
          ?.querySelector<HTMLElement>("input, button")
          ?.focus({ preventScroll: true });
      });
      return;
    }
    if (workshop && !dirty) return onCancel();
    if (!navigator.onLine)
      return setError("You are offline. Save again once you are back online.");
    setError(null);
    setSaving(true);
    // The panel can be left while this goes on: a reload would cut it off.
    const letGo = holdPageReload();
    const sendFailed = send();
    let done = false;
    try {
      let saved: WorkshopAdmin;
      if (workshop) {
        const changed = changedRequest(base, request);
        if (changed.sessions) {
          // All days go out together, so none that someone else added
          // meanwhile may be missing. The server looks once more as it saves.
          const { data: latest } = await refetch({ throwOnError: true });
          if (latest && !sameSessions(valuesOf(latest).sessions, base.sessions))
            return setError(
              "Someone else changed the days meanwhile. Check them, then save again.",
            );
          changed.sessionsBefore = latest?.sessions;
        }
        saved = await update.mutateAsync({
          workshopId: workshop.id,
          payload: changed,
        });
        if (tells > 0)
          say(`Saved. ${tells} ${tells === 1 ? "person" : "people"} told`);
        else {
          const back = undoOf(workshop, changed, saved);
          say(
            "Saved.",
            back
              ? () =>
                  update.mutateAsync({ workshopId: workshop.id, payload: back })
              : undefined,
          );
        }
      } else {
        saved = await create.mutateAsync(request);
        say("Draft made. Publish it when it is ready");
      }
      done = true;
      if (staysOpen()) {
        drop();
        onSaved(saved);
      }
    } catch (failure) {
      const { code, message: words } = getApiError(failure);
      const message = words || "Couldn't save it.";
      // Their days come into the form, to be looked at.
      if (code === "WORKSHOP_DAYS_CHANGED") void refetch();
      if (staysOpen()) setError(message);
      else say(`The workshop was not saved. ${message}`);
    } finally {
      if (!done) sendFailed();
      letGo();
      setSaving(false);
    }
  };

  const cancel = () => {
    if (!workshop) {
      const leave = () => {
        leavesRef.current = true;
        drop();
        close();
      };
      return picking ? askFirst(stopPicture, leave) : leave();
    }
    // As Cancel, which rests meanwhile.
    if (saving) return;
    if (picking) return askFirst(stopPicture, onCancel);
    if (!dirty) return onCancel();
    askFirst(
      {
        title: "Leave without saving?",
        description:
          "Your changes to this workshop are not saved yet. If you leave, they are lost.",
        confirmLabel: "Leave",
        // As the question of the panel itself.
        cancelLabel: "Stay",
      },
      onCancel,
    );
  };

  // Escape in a change goes back to the workshop, as X and Cancel do; only the
  // next one closes the panel.
  useEffect(() => {
    if (!workshop) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const body = formRef.current;
      const target = event.target instanceof Element ? event.target : null;
      const popup = target?.closest(
        "[role=menu], [role=listbox], [role=dialog], [aria-haspopup][aria-expanded=true]",
      );
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        !body ||
        // Theirs first: an open menu, a list, a small window, a question, also
        // while the keyboard is still on the button that opened it. Not any
        // dialog: a phone keeps its closed ones on the page.
        (popup && !popup.contains(body)) ||
        [
          ...document.querySelectorAll(
            "dialog[open], [aria-modal=true], [role=alertdialog]",
          ),
        ].some((open) => !open.contains(body)) ||
        // The page's own search beside the panel.
        (target?.closest("input, textarea, [contenteditable=true]") &&
          !body.contains(target))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const errorOf = (field: WorkshopProblem["field"]) =>
    problem?.field === field ? problem.message : null;
  // What is set under More options shows while they are folded.
  const folded = [
    form.summary ? "Summary" : null,
    form.description ? "Description" : null,
    form.hostUserId && form.hostUserId !== me.id ? host.name : null,
    form.isPaid && !form.courseId ? `₹${form.priceRupees || 0}` : null,
    form.resources.length > 0
      ? `${form.resources.length} ${form.resources.length === 1 ? "link" : "links"}`
      : null,
  ].filter(Boolean);

  return (
    <>
      <SidePanelHeader
        onClose={workshop ? cancel : undefined}
        title={
          <span className="text-base font-semibold text-(--text)">
            {workshop ? "Edit workshop" : "Create workshop"}
          </span>
        }
      />
      <div {...leaveCounts}>
        <UnsavedPanelGuard
          unsaved={
            saving || uploading || picking || (Boolean(workshop) && dirty)
          }
          allows={() => leavesRef.current}
          {...(uploading
            ? {
                title: "Stop the upload?",
                description:
                  "A recording is still uploading. If you leave, it stops, and what you changed here is lost.",
              }
            : saving
              ? {
                  title: "Still saving",
                  description:
                    "Leaving does not stop it: the workshop may still be saved.",
                }
              : picking
                ? stopPicture
                : {})}
        />
      </div>
      <form
        {...escapeCloses}
        aria-busy={saving}
        ref={formRef}
        noValidate
        autoComplete="off"
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving && !picking) void submit();
        }}
      >
        <div
          // What is typed while it is sent would be lost.
          inert={saving}
          className="grid min-h-0 flex-1 auto-rows-max grid-cols-[minmax(0,1fr)] content-start gap-4.5 overflow-x-hidden overflow-y-auto overscroll-contain p-5 max-sm:px-4"
        >
          <label data-field="title" className="grid gap-1.5">
            <span className="flex items-baseline justify-between gap-3">
              <span className={fieldLabelClasses}>Title</span>
              <FieldError>{errorOf("title")}</FieldError>
            </span>
            <input
              className={taskFieldClasses}
              value={form.title}
              onChange={(event) => change({ title: event.target.value })}
              placeholder="React performance day"
              maxLength={160}
              autoFocus
            />
          </label>
          <PictureField
            picture={{
              kind: "workshop",
              coverUrl: form.coverUrl,
            }}
            base={pictureOf(form.courseId)}
            onChange={change}
            onFailed={say}
            onBusy={setPicking}
          />
          <WorkshopDaysField
            sessions={form.sessions}
            onChange={(sessions) => change({ sessions })}
            defaultTimeZone={zone}
            stillSeen={(session) =>
              published ? learnersStillSee(base.sessions, session) : null
            }
            problem={problem}
          />
          <div className="grid gap-1.5">
            <span className={fieldLabelClasses}>Who it&apos;s for</span>
            <div className={`${taskFieldClasses} flex items-center`}>
              <ThemedSelect
                value={form.courseId}
                onValueChange={(courseId) =>
                  change({
                    courseId,
                    // Without a picture of its own it has its course's.
                    ...(!form.coverUrl ||
                    form.coverUrl === pictureOf(form.courseId)
                      ? { coverMediaId: null, coverUrl: pictureOf(courseId) }
                      : {}),
                  })
                }
                options={[
                  [
                    "",
                    "Everyone signed up",
                    {
                      flag: (
                        <Globe
                          size={18}
                          aria-hidden="true"
                          className="shrink-0 text-(--muted)"
                        />
                      ),
                    },
                  ],
                  ...courses.map(
                    ({ id, title, thumbnailUrl }) =>
                      [
                        id,
                        title,
                        {
                          flag: thumbnailUrl ? (
                            <CourseThumb
                              title={title}
                              url={thumbnailUrl}
                              size="sm"
                            />
                          ) : (
                            <Image
                              size={18}
                              aria-hidden="true"
                              className="shrink-0 text-(--muted)"
                            />
                          ),
                        },
                      ] as const,
                  ),
                  // One of a colleague: not in the list of your own courses.
                  ...(form.courseId &&
                  !courses.some(({ id }) => id === form.courseId)
                    ? [
                        [
                          form.courseId,
                          (workshop?.courseId === form.courseId &&
                            workshop.courseTitle) ||
                            "One course's learners",
                        ] as const,
                      ]
                    : []),
                ]}
                searchable={courses.length > 6}
                searchPlaceholder="Search courses"
                ariaLabel="Who it's for"
                triggerClassName={selectTriggerClass}
              />
            </div>
          </div>
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore(!more)}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent p-0 text-left text-[0.9375rem]! font-semibold! text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
          >
            <CaretRight
              size={14}
              aria-hidden="true"
              className={`shrink-0 transition-transform motion-reduce:transition-none ${more ? "rotate-90" : ""}`}
            />
            <span className="shrink-0">More options</span>
            {more ? null : (
              <span className="min-w-0 flex-1 truncate text-right text-[0.8125rem] font-normal text-(--muted)">
                {folded.join(", ") || "Summary, host, price"}
              </span>
            )}
          </button>
          {more ? (
            <>
              <label className="grid gap-1.5">
                <span className={fieldLabelClasses}>One-line summary</span>
                <input
                  className={taskFieldClasses}
                  value={form.summary}
                  onChange={(event) => change({ summary: event.target.value })}
                  placeholder="What learners will get from it"
                  maxLength={300}
                />
              </label>
              <div className="grid gap-1.5 [--rich-field:color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]">
                <span className={fieldLabelClasses}>Description</span>
                <QuizRichTextField
                  label="Description"
                  value={form.description}
                  onChange={(value) =>
                    change({ description: value.slice(0, 10_000) })
                  }
                  documentId={`workshop-${workshop?.id ?? "new"}-description`}
                  placeholder="What you will cover and what to prepare."
                  minHeight="min-h-28"
                />
              </div>
              <div className="grid gap-1.5">
                <span className={fieldLabelClasses}>Host</span>
                <div className={`${taskFieldClasses} flex items-center`}>
                  <ThemedSelect
                    value={host.id}
                    onValueChange={(hostUserId) => change({ hostUserId })}
                    options={[...hosts.values()].map(
                      ({ id, name, fullName, avatarUrl }) =>
                        [
                          id,
                          name,
                          {
                            flag: (
                              <StudentAvatar
                                name={fullName}
                                src={avatarUrl}
                                size={24}
                              />
                            ),
                          },
                        ] as const,
                    )}
                    searchable={hosts.size > 8}
                    searchPlaceholder="Search the team"
                    ariaLabel="Host"
                    triggerClassName={selectTriggerClass}
                  />
                </div>
              </div>
              {form.courseId ? null : (
                <>
                  <SwitchLine
                    label="Learners pay for it"
                    checked={form.isPaid}
                    onChange={(isPaid) => change({ isPaid })}
                  />
                  {form.isPaid ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      {(
                        [
                          ["price", "Price in ₹", "499", form.priceRupees],
                          ["seats", "Seats", "No limit", form.capacity],
                        ] as const
                      ).map(([field, label, hint, value]) => (
                        <label
                          key={field}
                          data-field={field}
                          className="grid content-start gap-1.5"
                        >
                          <span className={fieldLabelClasses}>{label}</span>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            className={taskFieldClasses}
                            value={value}
                            placeholder={hint}
                            onChange={({ target }) =>
                              change(
                                field === "price"
                                  ? { priceRupees: target.value }
                                  : {
                                      capacity: target.value,
                                      hasCapacity: target.value !== "",
                                    },
                              )
                            }
                          />
                          <FieldError>{errorOf(field)}</FieldError>
                        </label>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
              <Links
                links={form.resources}
                error={errorOf("links")}
                onChange={(resources) => change({ resources })}
              />
            </>
          ) : null}
          <p className="m-0 text-[0.8125rem]/5 text-(--muted)" role="status">
            {waiting
              ? waiting.text
              : published
                ? "When the time of a day changes, everybody in it gets one message."
                : workshop
                  ? "Learners see it when you publish it."
                  : "It starts as a draft. Learners see it when you publish it."}
          </p>
        </div>
        <div
          className={`grid shrink-0 gap-2.5 border-0 border-t px-5 py-4 max-sm:px-4 [&_button:last-child]:min-w-32 ${panelLineClasses}`}
        >
          {error ? (
            <p className="m-0 text-sm text-rose-500" role="alert">
              {error}
            </p>
          ) : null}
          <WindowButtons
            no="Cancel"
            onNo={cancel}
            yes={
              saving
                ? "Saving…"
                : !workshop
                  ? "Create draft"
                  : tells > 0
                    ? `Save and tell ${tells}`
                    : "Save"
            }
            disabled={picking}
            busy={saving}
          />
        </div>
      </form>
    </>
  );
}

function Links({
  links,
  error,
  onChange,
}: {
  links: WorkshopValues["resources"];
  error: string | null;
  onChange: (links: WorkshopValues["resources"]) => void;
}) {
  const type = (key: string, part: "title" | "url", value: string) =>
    onChange(
      links.map((link) =>
        link.key === key ? { ...link, [part]: value } : link,
      ),
    );
  return (
    <div data-field="links" className="grid gap-2">
      <span className={fieldLabelClasses}>Links for learners</span>
      {links.map((link, index) => (
        <div key={link.key} className="flex items-center gap-2">
          <input
            value={link.title}
            onChange={(event) => type(link.key, "title", event.target.value)}
            placeholder="Name"
            aria-label={`Name of link ${index + 1}`}
            maxLength={120}
            className={`${taskFieldClasses} min-w-0 flex-3 px-3.5!`}
          />
          <input
            type="url"
            value={link.url}
            onChange={(event) => type(link.key, "url", event.target.value)}
            placeholder="https://"
            aria-label={`Address of link ${index + 1}`}
            maxLength={2048}
            className={`${taskFieldClasses} min-w-0 flex-4 px-3.5!`}
          />
          <button
            type="button"
            onClick={() => onChange(links.filter((one) => one !== link))}
            aria-label={`Remove link ${index + 1}`}
            title="Remove this link"
            className="-mr-1.5 grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ))}
      <FieldError>{error}</FieldError>
      <Button
        variant="quiet"
        motion="static"
        elevation="flat"
        className="h-10.5! w-full rounded-xl! text-sm! font-semibold!"
        disabled={links.length >= 20}
        onClick={() =>
          onChange([...links, { key: crypto.randomUUID(), title: "", url: "" }])
        }
      >
        <Plus size={16} aria-hidden="true" />
        Add a link
      </Button>
    </div>
  );
}
