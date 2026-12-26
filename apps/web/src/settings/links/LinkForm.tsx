import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type {
  OfferCelebration,
  ShortLink,
  ShortLinkMode,
} from "@veolms/contracts";
import {
  CHANNEL_MEDIUMS,
  DEFAULT_OFFER_TITLE,
  utmWord,
} from "@veolms/contracts";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
} from "react";

import { Button } from "../../components/Button";
import { Checkbox } from "../../components/Checkbox";
import {
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { filterChipClassName } from "../../components/FilterChips";
import { UnsavedPanelGuard } from "../../components/SidePanel";
import { getCouponStatus } from "../../coupons/couponHelpers";
import { useDebounce } from "../../hooks/useDebounce";
import { getApiError } from "../../lib/api-error";
import { useDeviceDraft } from "../../lib/autosync/useDeviceDraft";
import { cn } from "../../lib/utils";
import { RestoredNotice } from "../../marketing/marketingUi";
import {
  CHANNEL_LOOKS,
  LINK_CHANNELS,
  type LinkChannel,
} from "../../marketing/sources/channels";
import { OfferCodeField } from "../../marketing/whatsapp/messages/OfferCodeField";
import { useCapabilities } from "../../services/authorization";
import { useCouponById, useCouponsList } from "../../services/coupons";
import { useCourses } from "../../services/courses";
import {
  useCreateShortLink,
  useShortLinkPathCheck,
  useUpdateShortLink,
} from "../../services/links";
import { ThemedSelect } from "../../ThemedSelect";
import { changedFields } from "./changedFields";
import { copyWhenReady } from "./LinkBadges";
import { LinkMessageFields } from "./LinkMessageFields";
import {
  formatLinkDate,
  linkAddress,
  linkInputClass,
  siteHost,
  toSitePath,
} from "./linkStyles";

/** The page picker's choice of the page with every course. */
const ALL_COURSES = "#all";

const MODES: readonly {
  value: ShortLinkMode;
  label: string;
  note: string;
  Icon: ComponentType<{ size?: number; weight?: "duotone" }>;
}[] = [
  {
    value: "redirect",
    label: "Redirect",
    note: "Visitors are sent on to the page.",
    Icon: ArrowSquareOut,
  },
  {
    value: "rewrite",
    label: "Show at this address",
    note: "The page is shown here, the address stays ours. For plain pages (syllabus, docs); pages that sign in or web apps need a redirect.",
    Icon: Eye,
  },
];

const STATUS_OPTIONS = [
  ["302", "302 · Temporary (recommended)"],
  ["301", "301 · Permanent"],
] as const;

const fieldLabel = "mb-1.5 block text-xs font-semibold text-(--text-secondary)";
const optional = <span className="font-normal text-(--muted)">• Optional</span>;

interface FormState {
  path: string;
  destination: string;
  channel: LinkChannel | null;
  /** Null until typed over: it follows the course and the channel. */
  name: string | null;
  couponCode: string;
  /** A message was asked for, without a coupon. */
  wantsMessage: boolean;
  offerTitle: string;
  offerMessage: string;
  celebration: OfferCelebration;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  mode: ShortLinkMode;
  status: "301" | "302";
  keepStorage: boolean;
}

function stateOf(link: ShortLink | undefined): FormState {
  return {
    path: link?.path.slice(1) ?? "",
    destination: link?.destination ?? "",
    channel: link?.channel ?? null,
    name: link ? (link.name ?? "") : null,
    couponCode: link?.couponCode ?? "",
    wantsMessage: Boolean(
      link &&
      (link.celebration || link.offerTitle || link.offerMessage) &&
      !link.couponCode,
    ),
    offerTitle: link?.offerTitle ?? "",
    offerMessage: link?.offerMessage ?? "",
    celebration: link?.celebration ?? "poppers",
    utmSource: link?.utmSource ?? "",
    utmMedium: link?.utmMedium ?? "",
    utmCampaign: link?.utmCampaign ?? "",
    utmContent: link?.utmContent ?? "",
    mode: link?.mode ?? "redirect",
    status: link?.redirectStatus === 301 ? "301" : "302",
    keepStorage: link?.keepStorage ?? false,
  };
}

/** What the API is sent for a form as it stands. */
function bodyOf(
  state: FormState,
  /** For a name never typed over. */
  autoName: string,
  /** For an address left empty. */
  suggestedPath: string,
) {
  // Only our own pages see a visit, take a coupon and show a message. They
  // can only be redirects: showing our own page at another of our addresses
  // would loop.
  const destination = toSitePath(state.destination);
  const toOwnPage = destination.startsWith("/");
  const takesCampaign = toOwnPage || destination === "";
  const mode: ShortLinkMode = toOwnPage ? "redirect" : state.mode;
  const couponCode = takesCampaign ? state.couponCode.trim().toUpperCase() : "";
  const wantsMessage =
    takesCampaign && (couponCode !== "" || state.wantsMessage);
  const own = (value: string) => (takesCampaign && value.trim()) || null;
  return {
    path: state.path.trim() === "" ? suggestedPath : state.path,
    destination,
    mode,
    // A permanent redirect is only offered for another site's address.
    redirectStatus:
      !toOwnPage && state.status === "301" ? (301 as const) : (302 as const),
    keepStorage: mode === "rewrite" && state.keepStorage,
    name: (state.name ?? autoName).trim().slice(0, 120) || null,
    channel: takesCampaign ? state.channel : null,
    utmSource: own(state.utmSource),
    utmMedium: own(state.utmMedium),
    utmCampaign: own(state.utmCampaign),
    utmContent: own(state.utmContent),
    couponCode: couponCode || null,
    celebration: wantsMessage ? state.celebration : null,
    // With no coupon and no effect, the words are all there is to show.
    offerTitle: wantsMessage
      ? state.offerTitle.trim() ||
        (!couponCode && state.celebration === "none"
          ? DEFAULT_OFFER_TITLE
          : null)
      : null,
    offerMessage: wantsMessage ? state.offerMessage.trim() || null : null,
  };
}

/**
 * Creates a link, or edits one (`link`), in the Links side panel: the page it
 * opens, where it will be shared, its coupon and message; the rest is under
 * More options. What is typed but not created or saved is kept on the device.
 */
export function LinkForm({
  link,
  onCancel,
  onSaved,
}: {
  link?: ShortLink;
  onCancel: () => void;
  /** `copy`: a new link's address on its way to the clipboard. */
  onSaved: (link: ShortLink, copy?: Promise<boolean>) => void;
}) {
  // An edit remembers the link it started from. Saving sends only what differs
  // from it, so a change someone else made meanwhile stays; and an old draft
  // is dropped once the link has changed.
  const base = link && JSON.stringify(stateOf(link));
  const draft = useDeviceDraft<FormState & { base?: string }>({
    key: link
      ? { entity: "link", entityId: link.id, scope: "edit" }
      : { entity: "new-link", entityId: "link", scope: "form" },
    initialValue: link ? { ...stateOf(link), base } : stateOf(link),
    accept: link ? (kept) => kept?.base === base : undefined,
  });
  const form = draft.value;
  const patch = (changes: Partial<FormState>) =>
    draft.setValue((current) => ({ ...current, ...changes }));
  const [more, setMore] = useState(link?.mode === "rewrite");
  const [error, setError] = useState<string | null>(null);
  // Saved, or given up with Cancel: nothing is left to ask about.
  const finishedRef = useRef(false);
  const create = useCreateShortLink();
  const update = useUpdateShortLink();
  const saving = create.isPending || update.isPending;
  // The link changed after its draft was put back (the list was refreshed).
  const outdated = draft.restored && form.base !== base && !saving;
  const { startOver } = draft;
  useEffect(() => {
    if (outdated) startOver();
  }, [outdated, startOver]);

  const debouncedPath = useDebounce(form.path.trim(), 300);
  const check = useShortLinkPathCheck(debouncedPath, { linkId: link?.id });
  const result = check.data;
  const pathIsEmpty = form.path.trim() === "";
  const checkIsCurrent = Boolean(result) && debouncedPath === form.path.trim();
  const pathRefused =
    !pathIsEmpty && checkIsCurrent && result?.available === false;
  const idSuffix = link?.id ?? "new";

  const destination = toSitePath(form.destination);
  const toOwnPage = destination.startsWith("/");
  const mode: ShortLinkMode = toOwnPage ? "redirect" : form.mode;
  // Shown before a page is chosen too, so staff see what a link can do.
  const takesCampaign = toOwnPage || destination === "";

  const courses = useCourses().data?.courses ?? [];
  const courseKey = /^\/courses\/([^/?#]+)/u.exec(destination)?.[1];
  const course = courseKey
    ? courses.find(({ id, slug }) => id === courseKey || slug === courseKey)
    : undefined;

  const toAllCourses = /^\/courses\/?(?:[?#]|$)/u.test(destination);

  const autoName = [
    toAllCourses ? "All courses" : course?.title,
    takesCampaign && form.channel && CHANNEL_LOOKS[form.channel].label,
  ]
    .filter(Boolean)
    .join(" · ");
  const name = form.name ?? autoName;

  const { can } = useCapabilities();
  const mayUseCoupons = can("coupon.manage") && can("coupon.read");
  const couponCode = takesCampaign ? form.couponCode.trim().toUpperCase() : "";
  const coupons = useCouponsList({ limit: 100, enabled: mayUseCoupons });
  const newest = coupons.data?.pages
    .flatMap((page) => page.items)
    .find((item) => item.code === couponCode);
  // An older coupon than the first page holds is looked up by its code.
  const sought = useDebounce(couponCode, 300);
  const searched = useCouponsList({
    limit: 100,
    filters: { search: sought },
    enabled:
      mayUseCoupons && sought !== "" && !newest && Boolean(coupons.hasNextPage),
  });
  // It keeps the last answer while loading: only the exact code counts.
  const listed =
    newest ??
    searched.data?.pages
      .flatMap((page) => page.items)
      .find((item) => item.code === couponCode);
  const coupon = useCouponById(listed?.id).data;
  const courseIds = coupon?.restrictedCourseIds?.length
    ? coupon.restrictedCourseIds
    : null;
  const couponStatus = listed && getCouponStatus(listed);
  // As the server words the offer: the opened course's own rate, or the
  // highest saving on a page that shows every course.
  const ownRate =
    course &&
    coupon?.discountRules.find(
      (rule) => rule.targetType === "course" && rule.targetId === course.id,
    );
  const upToPercent = (!course && listed?.upToPercent) || null;
  const offerTerms = listed && {
    discountType: upToPercent ? null : (ownRate ?? listed).discountType,
    discountValue: upToPercent ? null : (ownRate ?? listed).discountValue,
    upToPercent,
  };
  const wrongCourse =
    course &&
    coupon &&
    (courseIds
      ? !courseIds.includes(course.id)
      : Boolean(coupon.restrictedBundleIds?.length));

  const wantsMessage =
    takesCampaign && (couponCode !== "" || form.wantsMessage);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const suggested = result?.suggestion ?? "";
    const body = bodyOf(form, autoName, suggested);
    try {
      if (link) {
        const before = JSON.parse(form.base!) as FormState;
        const changes = changedFields(
          body,
          bodyOf(before, autoName, suggested),
        );
        const updated = Object.keys(changes).length
          ? await update.mutateAsync({ id: link.id, body: changes })
          : link;
        draft.forget();
        finishedRef.current = true;
        onSaved(updated);
        return;
      }
      const made = create.mutateAsync(body);
      const copy = copyWhenReady(made.then(linkAddress));
      const saved = await made;
      draft.forget();
      finishedRef.current = true;
      onSaved(saved, copy);
    } catch (caught) {
      setError(getApiError(caught).message);
    }
  };

  const utmFields = [
    ["utmSource", "UTM source", form.channel],
    ["utmMedium", "UTM medium", form.channel && CHANNEL_MEDIUMS[form.channel]],
    [
      "utmCampaign",
      "UTM campaign",
      form.channel && utmWord(name || result?.suggestion || form.path),
    ],
    ["utmContent", "UTM content", null],
  ] as const;

  return (
    <form
      onSubmit={submit}
      className="flex min-h-0 flex-1 flex-col"
      aria-label={link ? `Edit ${link.path}` : "New link"}
    >
      <UnsavedPanelGuard
        unsaved={draft.isKept}
        allows={() => finishedRef.current}
        description="Your changes to this link are not saved yet. If you leave, they are kept on this device only, until you open it again."
      />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
        {draft.restored && <RestoredNotice onStartOver={draft.startOver} />}

        <div>
          <label
            htmlFor={`link-destination-${idSuffix}`}
            className={fieldLabel}
          >
            Page to open
          </label>
          <div className="grid gap-2">
            <div className={filterControlClasses}>
              <ThemedSelect
                value={course?.id ?? (toAllCourses ? ALL_COURSES : "")}
                onValueChange={(id) => {
                  const picked = courses.find((item) => item.id === id);
                  patch({
                    destination: picked
                      ? `/courses/${encodeURIComponent(picked.slug || picked.id)}/overview`
                      : id === ALL_COURSES
                        ? "/courses"
                        : "",
                  });
                }}
                options={[
                  ["", "Choose a course"],
                  [ALL_COURSES, "All courses"],
                  ...courses.map(({ id, title }) => [id, title] as const),
                ]}
                searchable={courses.length > 8}
                searchPlaceholder="Search courses"
                ariaLabel="Course"
                triggerClassName={`${filterSelectTriggerClasses} w-full`}
              />
            </div>
            <input
              id={`link-destination-${idSuffix}`}
              className={linkInputClass}
              type="text"
              inputMode="url"
              value={form.destination}
              onChange={(event) => patch({ destination: event.target.value })}
              onBlur={() => patch({ destination })}
              placeholder="Or paste an address or path"
              required
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>

        {takesCampaign && (
          <fieldset>
            <legend className={fieldLabel}>Where will you share it?</legend>
            <div className="flex flex-wrap gap-2">
              {LINK_CHANNELS.map((channel) => {
                const chosen = form.channel === channel;
                return (
                  // Pressed again, it is let go: none is a fine answer.
                  <button
                    key={channel}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => patch({ channel: chosen ? null : channel })}
                    className={cn(
                      filterChipClassName,
                      "cursor-pointer aria-pressed:bg-(--accent)! aria-pressed:text-(--on-accent)!",
                    )}
                  >
                    {CHANNEL_LOOKS[channel].label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}

        <div>
          <label htmlFor={`link-name-${idSuffix}`} className={fieldLabel}>
            Name {optional}
          </label>
          <input
            id={`link-name-${idSuffix}`}
            className={linkInputClass}
            value={name}
            maxLength={120}
            onChange={(event) => patch({ name: event.target.value })}
            autoComplete="off"
          />
        </div>

        {takesCampaign && mayUseCoupons && (
          <div>
            <OfferCodeField
              id={`link-coupon-${idSuffix}`}
              label="Coupon"
              noneLabel="No coupon"
              className="grid-cols-1"
              value={form.couponCode}
              max={50}
              required={false}
              onChange={(code) => patch({ couponCode: code })}
            />
            {wrongCourse && (
              <p className="mt-1 text-xs text-amber-500" role="status">
                This coupon is not for {course.title}.
              </p>
            )}
            {listed && couponStatus === "scheduled" && (
              <p className="mt-1 text-xs text-amber-500" role="status">
                This coupon starts on{" "}
                {formatLinkDate(new Date(listed.startsAt).toISOString())}.
              </p>
            )}
          </div>
        )}

        {takesCampaign && (
          <div className="flex flex-col gap-3">
            {couponCode ? (
              <span className="text-xs font-semibold text-(--text-secondary)">
                Message when opened
              </span>
            ) : (
              <Checkbox
                checked={form.wantsMessage}
                onCheckedChange={(checked) => patch({ wantsMessage: checked })}
                label="Message when opened"
              />
            )}
            {wantsMessage && (
              <LinkMessageFields
                idSuffix={idSuffix}
                title={form.offerTitle}
                message={form.offerMessage}
                celebration={form.celebration}
                coupon={
                  listed
                    ? {
                        code: listed.code,
                        discountType: offerTerms!.discountType,
                        discountValue: offerTerms!.discountValue,
                        upToPercent: offerTerms!.upToPercent,
                        coursePrices: [],
                        expiresAt: new Date(listed.expiresAt).toISOString(),
                        courseIds,
                        state:
                          couponStatus === "active"
                            ? "active"
                            : couponStatus === "scheduled"
                              ? "not_started"
                              : "ended",
                      }
                    : null
                }
                applied={Boolean(course) && !wrongCourse}
                aboveCourses={toAllCourses}
                onChange={patch}
              />
            )}
          </div>
        )}

        <button
          type="button"
          aria-expanded={more || pathRefused}
          onClick={() => setMore((open) => !open)}
          className="flex cursor-pointer items-center gap-1.5 self-start border-none bg-transparent p-0 text-sm font-semibold text-(--accent-ink,var(--accent))"
        >
          More options
          <CaretDown
            size={14}
            weight="bold"
            aria-hidden
            className={more || pathRefused ? "rotate-180" : undefined}
          />
        </button>

        {(more || pathRefused) && (
          <>
            <div>
              <label htmlFor={`link-path-${idSuffix}`} className={fieldLabel}>
                Short address
              </label>
              <div className="flex items-stretch">
                <span className="flex items-center rounded-l-[10px] border border-r-0 border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-(--surface-strong) px-2.5 text-sm text-(--muted)">
                  {siteHost()}/
                </span>
                <input
                  id={`link-path-${idSuffix}`}
                  className={`${linkInputClass} rounded-l-none`}
                  value={form.path}
                  onChange={(event) =>
                    patch({ path: event.target.value.replace(/^\/+/u, "") })
                  }
                  placeholder={
                    pathIsEmpty && result?.suggestion
                      ? `${result.suggestion.slice(1)} (suggested)`
                      : "nodejs"
                  }
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={pathRefused}
                  aria-describedby={`link-path-note-${idSuffix}`}
                />
              </div>
              <p
                id={`link-path-note-${idSuffix}`}
                className="mt-1.5 min-h-5 text-xs text-(--muted)"
                aria-live="polite"
              >
                {pathIsEmpty ? (
                  "Leave empty to use the suggested short path. Capitals don't matter."
                ) : checkIsCurrent && result ? (
                  result.available ? (
                    <span className="inline-flex items-center gap-1 text-(--success)">
                      <CheckCircle size={14} weight="fill" aria-hidden />
                      {result.path} is free
                    </span>
                  ) : (
                    <span className="inline-flex flex-wrap items-center gap-1 text-rose-500">
                      <WarningCircle size={14} weight="fill" aria-hidden />
                      {result.reason}
                      {result.suggestion && (
                        <button
                          type="button"
                          className="font-semibold text-(--accent-ink,var(--accent)) underline-offset-2 hover:underline"
                          onClick={() =>
                            patch({ path: result.suggestion!.slice(1) })
                          }
                        >
                          Use {result.suggestion}
                        </button>
                      )}
                    </span>
                  )
                ) : check.isError && debouncedPath === form.path.trim() ? (
                  <span className="inline-flex flex-wrap items-center gap-1 text-rose-500">
                    <WarningCircle size={14} weight="fill" aria-hidden />
                    We couldn&rsquo;t check this address.
                    <button
                      type="button"
                      className="font-semibold text-(--accent-ink,var(--accent)) underline-offset-2 hover:underline"
                      onClick={() => void check.refetch()}
                    >
                      Try again
                    </button>
                  </span>
                ) : (
                  "Checking…"
                )}
              </p>
            </div>

            {takesCampaign && (
              <div className="grid grid-cols-2 gap-3">
                {utmFields.map(([key, label, used]) => (
                  <div key={key} className="min-w-0">
                    <label
                      htmlFor={`link-${key}-${idSuffix}`}
                      className={fieldLabel}
                    >
                      {label}
                    </label>
                    <input
                      id={`link-${key}-${idSuffix}`}
                      className={linkInputClass}
                      value={form[key]}
                      maxLength={120}
                      placeholder={used || "None"}
                      onChange={(event) => patch({ [key]: event.target.value })}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </div>
                ))}
              </div>
            )}

            <fieldset className="flex flex-col gap-2">
              <legend className={fieldLabel}>When someone opens it</legend>
              {MODES.map(({ value, label, note, Icon }) => {
                const unavailable = toOwnPage && value === "rewrite";
                return (
                  <label
                    key={value}
                    className={`flex items-start gap-3 rounded-xl border p-3 transition-colors ${
                      unavailable
                        ? "cursor-not-allowed border-[color-mix(in_srgb,var(--text)_12%,transparent)] opacity-50"
                        : mode === value
                          ? "cursor-pointer border-(--accent) bg-(--accent)/8"
                          : "cursor-pointer border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:bg-(--hover)"
                    }`}
                  >
                    <input
                      type="radio"
                      name={`link-mode-${idSuffix}`}
                      value={value}
                      checked={mode === value}
                      disabled={unavailable}
                      onChange={() => patch({ mode: value })}
                      aria-label={label}
                      aria-describedby={`link-mode-note-${value}-${idSuffix}`}
                      className="mt-1 accent-(--accent)"
                    />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-(--text)">
                        <Icon size={16} weight="duotone" />
                        {label}
                      </span>
                      <span
                        id={`link-mode-note-${value}-${idSuffix}`}
                        className="mt-0.5 block text-xs text-(--muted)"
                      >
                        {unavailable
                          ? "Not for a page on this site: it is sent there instead."
                          : note}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>

            {mode === "rewrite" && (
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] p-3 hover:bg-(--hover)">
                <input
                  type="checkbox"
                  checked={form.keepStorage}
                  onChange={(event) =>
                    patch({ keepStorage: event.target.checked })
                  }
                  aria-describedby={`link-keep-note-${idSuffix}`}
                  className="mt-1 accent-(--accent)"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-(--text)">
                    Keep the page&apos;s settings
                  </span>
                  <span
                    id={`link-keep-note-${idSuffix}`}
                    className="mt-0.5 block text-xs text-(--muted)"
                  >
                    Lets the page remember things like its theme and panel sizes
                    after a reload. It then shares this site&apos;s storage and
                    sign-in, so turn it on only for pages we wrote ourselves.
                  </span>
                </span>
              </label>
            )}

            {mode === "redirect" && !takesCampaign && (
              <div>
                <span className={fieldLabel} id={`link-status-${idSuffix}`}>
                  Redirect type
                </span>
                <div className={filterControlClasses}>
                  <ThemedSelect
                    value={form.status}
                    onValueChange={(status) => patch({ status })}
                    options={STATUS_OPTIONS}
                    ariaLabel="Redirect type"
                    triggerClassName={`${filterSelectTriggerClasses} w-full`}
                  />
                </div>
                {form.status === "301" && (
                  <p className="mt-1.5 text-xs text-amber-500">
                    Use 301 only for an address that will not change: it may be
                    remembered.
                  </p>
                )}
              </div>
            )}
          </>
        )}

        {error && (
          <p role="alert" className="text-sm font-semibold text-rose-500">
            {error}
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] p-4">
        <Button
          variant="quiet"
          className="h-10 rounded-[10px] px-4 text-sm font-semibold"
          onClick={() => {
            draft.forget();
            finishedRef.current = true;
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={saving || pathRefused}
          className="h-10 rounded-[10px] px-4 text-sm font-semibold disabled:opacity-60"
        >
          {saving ? "Saving…" : link ? "Save changes" : "Create link"}
        </Button>
      </div>
    </form>
  );
}
