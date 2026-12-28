import { ArrowsClockwiseIcon as ArrowsClockwise } from "@phosphor-icons/react/ArrowsClockwise";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { ClockCounterClockwiseIcon as ClockCounterClockwise } from "@phosphor-icons/react/ClockCounterClockwise";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { PauseCircleIcon as PauseCircle } from "@phosphor-icons/react/PauseCircle";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlayCircleIcon as PlayCircle } from "@phosphor-icons/react/PlayCircle";
import { SignInIcon as SignIn } from "@phosphor-icons/react/SignIn";
import { TimerIcon as Timer } from "@phosphor-icons/react/Timer";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import type {
  TaAccount,
  TaActivityEvent,
  TaAdminSignInResponse,
} from "@veolms/contracts";
import { useDeferredValue, useEffect, useState, type ReactNode } from "react";
import { LoadError } from "../../components/LoadError";
import { Button } from "../../components/Button";
import { filterChipClassName } from "../../components/FilterChips";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { SidePanelHeader } from "../../components/SidePanel";
import { TimeAgo } from "../../components/TimeAgo";
import { copyTextToClipboard } from "../../lib/clipboard";
import {
  useRemoveTaAccount,
  useRequestTaAdminSignIn,
  useTaAccount,
  useTaActivity,
  useUpdateTaAccount,
} from "../../services/ta-accounts";
import { useTeamUserSearch } from "../../services/team";
import { formatSessionDevice } from "../../settings/sessionDisplay";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import type { ToastMessage } from "../../ToastNotification";
import { EditRolesPanel } from "../members/EditRolesPanel";
import { formatLastActive } from "../teamFormat";
import {
  chipClassName,
  PersonAvatar,
  RoleChips,
  secondaryButtonClassName,
  StatusChip,
} from "../TeamBits";
import { useTeamAccess } from "../useTeamAccess";
import { askFirst } from "../../shell/askFirst";

// The theme border is see-through on panels; this faint line shows in both themes.
const line = "border-[color-mix(in_srgb,var(--text)_9%,transparent)]";
const tint = "bg-[color-mix(in_srgb,var(--surface-strong)_45%,transparent)]";
const card = `rounded-xl border bg-(--card-surface) p-3.5 ${line}`;

type Tab = "account" | "activity";

/**
 * A TA account, as admins look after it: which learner gets its sign-in
 * codes, its roles and badge, suspending or removing it, and what it did.
 * Drawn in the `SidePanel` of the page it was opened from.
 */
export function ManageTaPanel({
  userId,
  onClose,
  setNotice,
  initialTab = "account",
}: {
  userId: string;
  onClose: () => void;
  setNotice?: (message: ToastMessage) => void;
  /** "activity" opens straight on what the TA did. */
  initialTab?: Tab;
}) {
  const query = useTaAccount(userId);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [editingRoles, setEditingRoles] = useState(false);
  const account = query.data?.account;

  if (editingRoles && account) {
    return (
      <EditRolesPanel
        member={{
          userId: account.userId,
          invitationId: null,
          name: account.displayName,
          email: account.email,
          avatarUrl: account.avatarUrl,
          status: "active",
          roles: account.roles,
          title: account.title,
        }}
        onSaved={() => setEditingRoles(false)}
        onCancel={() => setEditingRoles(false)}
        setNotice={setNotice}
      />
    );
  }

  return (
    <>
      <SidePanelHeader title="TA account" />
      <div className={`shrink-0 border-b px-5 pt-5 pb-4 ${line}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {account ? (
              <PersonAvatar
                name={account.displayName}
                email={account.email}
                avatarUrl={account.avatarUrl}
              />
            ) : (
              <span
                className={`size-10 shrink-0 rounded-full bg-(--hover) ${query.isError ? "" : "animate-pulse"}`}
              />
            )}
            <div className="min-w-0">
              <h2 className="truncate text-xl font-bold text-(--text)">
                {account?.displayName ?? "TA account"}
              </h2>
              <p className="truncate text-xs text-(--muted)">
                {account?.email ?? (query.isError ? "Not loaded" : "Loading…")}
              </p>
            </div>
          </div>
        </div>
        <div role="tablist" aria-label="TA account" className="mt-4 flex gap-2">
          {(
            [
              ["account", "Account"],
              ["activity", "Activity"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`${filterChipClassName} cursor-pointer`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {query.isError && !query.data ? (
          <LoadError
            subject="this TA account"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : !account ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="h-20 animate-pulse rounded-xl bg-(--hover)"
              />
            ))}
          </div>
        ) : tab === "account" ? (
          <AccountTab
            account={account}
            onEditRoles={() => setEditingRoles(true)}
            onRemoved={onClose}
            setNotice={setNotice}
          />
        ) : (
          <ActivityList userId={account.userId} />
        )}
      </div>
    </>
  );
}

/** One line of the account card: what it is, its value, and its action. */
function SettingRow({
  label,
  children,
  action,
}: {
  label: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={`border-b px-4 py-3 last:border-b-0 ${line}`}>
      <div className="mb-1.5 flex min-h-7 items-center justify-between gap-2">
        <p className="m-0 text-[11px] font-bold tracking-wider text-(--muted) uppercase">
          {label}
        </p>
        {/* Buttons inherit their size (a global rule), so it is set here. */}
        {action ? <div className="-mr-2 shrink-0 text-xs">{action}</div> : null}
      </div>
      {children}
    </div>
  );
}

const rowButtonClassName =
  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) disabled:pointer-events-none disabled:opacity-55";

function AccountTab({
  account,
  onEditRoles,
  onRemoved,
  setNotice,
}: {
  account: TaAccount;
  onEditRoles: () => void;
  onRemoved: () => void;
  setNotice?: (message: ToastMessage) => void;
}) {
  const { can } = useTeamAccess();
  const canChange = can("role.assign");
  const update = useUpdateTaAccount();
  const remove = useRemoveTaAccount();
  const [relinking, setRelinking] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suspended = account.status === "suspended";
  const linked =
    account.main && account.mainState === "ok" ? account.main : null;

  const run = async (
    payload: Parameters<typeof update.mutateAsync>[0]["payload"],
    done: string,
  ) => {
    setError(null);
    try {
      await update.mutateAsync({ userId: account.userId, payload });
      setNotice?.({ type: "success", message: done });
      return true;
    } catch (cause) {
      setError(
        (cause as { message?: string }).message ?? "Something went wrong.",
      );
      return false;
    }
  };

  const removeAccount = async () => {
    setError(null);
    try {
      await remove.mutateAsync(account.userId);
      setConfirmRemove(false);
      setNotice?.({
        type: "success",
        message: `${account.email} was removed. The learner keeps their own account.`,
      });
      onRemoved();
    } catch (cause) {
      setConfirmRemove(false);
      setError(
        (cause as { message?: string }).message ?? "Something went wrong.",
      );
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {suspended ? (
          <StatusChip tone="warning">Suspended</StatusChip>
        ) : account.mainState !== "ok" ? (
          <StatusChip tone="danger">Can&apos;t sign in</StatusChip>
        ) : (
          <StatusChip tone="success">Active</StatusChip>
        )}
        <span className="text-xs text-(--muted)">
          Last sign-in {formatLastActive(account.lastSignInAt).toLowerCase()}
        </span>
      </div>

      {canChange ? (
        <AdminSignInCard account={account} setNotice={setNotice} />
      ) : null}

      <div className={`overflow-hidden rounded-xl border ${tint} ${line}`}>
        <SettingRow
          label="Sign-in codes go to"
          action={
            canChange && !relinking ? (
              <button
                type="button"
                onClick={() => setRelinking(true)}
                className={rowButtonClassName}
              >
                <LinkSimple size={14} weight="bold" aria-hidden="true" />
                {linked ? "Change" : "Link a learner"}
              </button>
            ) : null
          }
        >
          {linked ? (
            <div className="flex min-w-0 items-center gap-3">
              <PersonAvatar
                name={linked.displayName}
                email={linked.email ?? linked.username}
                avatarUrl={linked.avatarUrl}
              />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-(--text)">
                  {linked.displayName}
                </span>
                <span className="flex items-center gap-1 truncate text-xs text-(--muted)">
                  <ChatCircleDots size={13} weight="bold" aria-hidden="true" />@
                  {linked.username} · in their chats
                </span>
              </span>
            </div>
          ) : (
            <p className="m-0 flex items-start gap-2 text-sm text-(--text)">
              <WarningCircle
                size={17}
                weight="bold"
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-rose-500"
              />
              {account.mainState === "deleted"
                ? "The learner's account was deleted, so the TA can't get sign-in codes."
                : "No learner is linked, so the TA can't get sign-in codes."}
            </p>
          )}
          {relinking ? (
            <RelinkPicker
              excludeUserIds={[
                account.userId,
                ...(account.main ? [account.main.userId] : []),
              ]}
              pending={update.isPending}
              onCancel={() => setRelinking(false)}
              onPick={(learner) =>
                askFirst(
                  {
                    title: `Send sign-in codes to ${learner.name}?`,
                    description:
                      "They can then sign in as this TA. The TA is signed out now.",
                    confirmLabel: "Link",
                  },
                  () =>
                    void run(
                      { mainUserId: learner.userId },
                      `Sign-in codes now go to ${learner.name}. The TA was signed out.`,
                    ).then((ok) => {
                      if (ok) setRelinking(false);
                    }),
                )
              }
            />
          ) : null}
        </SettingRow>

        <SettingRow
          label="Roles and badge"
          action={
            canChange ? (
              <button
                type="button"
                onClick={onEditRoles}
                className={rowButtonClassName}
              >
                <PencilSimple size={14} weight="bold" aria-hidden="true" />
                Edit
              </button>
            ) : null
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <RoleChips roles={account.roles} />
            <span className="text-xs text-(--muted)">
              Badge{" "}
              <span className={chipClassName}>{account.title || "TA"}</span>
            </span>
          </div>
          {account.hasExtraRoles ? (
            <p className="m-0 mt-1.5 text-xs text-(--muted)">
              Signs in with two-factor verification.
            </p>
          ) : null}
        </SettingRow>

        <SettingRow
          label="Name and picture"
          action={
            canChange ? (
              <button
                type="button"
                disabled={update.isPending || account.mainState !== "ok"}
                onClick={() =>
                  void run(
                    { refreshFromMain: true },
                    "Name and picture copied from the learner.",
                  )
                }
                className={rowButtonClassName}
              >
                <ArrowsClockwise size={14} weight="bold" aria-hidden="true" />
                Copy from learner
              </button>
            ) : null
          }
        >
          <p className="m-0 text-sm text-(--text-secondary)">
            Same as the learner&apos;s. The TA can&apos;t change it.
          </p>
        </SettingRow>
      </div>

      {error ? (
        <p role="alert" className="m-0 text-sm text-rose-500">
          {error}
        </p>
      ) : null}

      {canChange || can("team.remove") ? (
        <div
          className={`flex flex-wrap items-center gap-2 border-t pt-4 text-sm ${line}`}
        >
          {canChange ? (
            <button
              type="button"
              disabled={update.isPending}
              onClick={() => {
                if (suspended)
                  void run({ status: "active" }, "The TA can sign in again.");
                else
                  askFirst(
                    {
                      title: `Suspend ${account.displayName}?`,
                      description:
                        "They are signed out now and can't sign in until you press Resume.",
                      confirmLabel: "Suspend",
                    },
                    () =>
                      void run(
                        { status: "suspended" },
                        "Suspended. The TA was signed out and can't sign in.",
                      ),
                  );
              }}
              className={secondaryButtonClassName}
            >
              {suspended ? (
                <PlayCircle size={16} weight="bold" aria-hidden="true" />
              ) : (
                <PauseCircle size={16} weight="bold" aria-hidden="true" />
              )}
              {suspended ? "Resume" : "Suspend"}
            </button>
          ) : null}
          {can("team.remove") ? (
            <button
              type="button"
              onClick={() => setConfirmRemove(true)}
              className={`${secondaryButtonClassName} text-rose-500! hover:text-rose-500!`}
            >
              <XCircle size={16} weight="bold" aria-hidden="true" />
              Remove TA account
            </button>
          ) : null}
        </div>
      ) : null}

      <ConfirmActionModal
        id="ta-account-remove"
        isOpen={confirmRemove}
        isPending={remove.isPending}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => void removeAccount()}
        icon={XCircle}
        tone="danger"
        emphasis="cancel"
        title={`Remove ${account.email}?`}
        description="It is signed out and can't sign in again. Its answers stay with their TA badge. The learner keeps their own account."
        cancelLabel="Keep"
        confirmLabel="Remove"
        pendingLabel="Removing…"
      />
    </div>
  );
}

/** "14:58": minutes and seconds left. */
function formatLeft(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * "Sign in as this TA": for 15 minutes the account's codes come to the
 * admin's own chats, so an admin can see the TA's chats and discussions as
 * the TA sees them. Not for an account holding more than the TA role.
 */
function AdminSignInCard({
  account,
  setNotice,
}: {
  account: TaAccount;
  setNotice?: (message: ToastMessage) => void;
}) {
  const request = useRequestTaAdminSignIn();
  const [ready, setReady] = useState<
    (TaAdminSignInResponse & { endsAt: number }) | null
  >(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = ready ? ready.endsAt - now : 0;
  const open = ready !== null && left > 0;

  useEffect(() => {
    if (!ready) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ready]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const unavailable =
    account.status !== "active"
      ? "Resume the account to sign in to it."
      : account.mainState !== "ok"
        ? "Link a learner to sign in to it."
        : account.hasExtraRoles
          ? "It has more than the TA role, so only its learner can sign in to it."
          : null;

  const ask = async () => {
    setError(null);
    try {
      const answer = await request.mutateAsync(account.userId);
      const at = Date.now();
      setNow(at);
      setReady({ ...answer, endsAt: at + answer.minutes * 60_000 });
    } catch (cause) {
      setError(
        (cause as { message?: string }).message ?? "Something went wrong.",
      );
    }
  };

  const copyEmail = async () => {
    if (!ready) return;
    const ok = await copyTextToClipboard(ready.email);
    setCopied(ok);
    setNotice?.(
      ok
        ? { type: "success", message: "Email copied" }
        : { type: "error", message: "Couldn't copy the email." },
    );
  };

  return (
    <section
      aria-labelledby="ta-admin-sign-in-title"
      className="rounded-xl border border-(--accent)/25 bg-(--accent)/6 p-4"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-(--accent)/12 text-(--accent-ink,var(--accent))">
          <SignIn size={18} weight="bold" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              id="ta-admin-sign-in-title"
              className="m-0 text-sm font-semibold text-(--text)"
            >
              Check what the TA did
            </h3>
            {open ? (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-(--accent)/12 px-2 py-0.5 text-[11px] font-semibold text-(--accent-ink,var(--accent)) tabular-nums"
                aria-label={`${formatLeft(left)} left`}
              >
                <Timer size={12} weight="bold" aria-hidden="true" />
                {formatLeft(left)} left
              </span>
            ) : null}
          </div>
          <p className="m-0 mt-0.5 text-xs leading-relaxed text-(--muted)">
            {open
              ? "Its sign-in codes come to your chats, not the learner's."
              : (unavailable ??
                "Sign in to this account to see its chats and discussions as the TA sees them. Logged in its activity.")}
          </p>
        </div>
      </div>

      {open ? (
        <>
          <div
            className={`mt-3 flex items-center gap-2 rounded-lg border bg-(--card-surface) py-1.5 pr-1.5 pl-3 text-xs ${line}`}
          >
            <span className="min-w-0 flex-1 truncate font-mono text-sm text-(--text)">
              {ready.email}
            </span>
            <button
              type="button"
              onClick={() => void copyEmail()}
              aria-label={copied ? "Email copied" : "Copy email"}
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                copied
                  ? "bg-emerald-500/12 text-emerald-500"
                  : "bg-(--surface-strong) text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
              }`}
            >
              {copied ? (
                <Check size={14} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={14} weight="bold" aria-hidden="true" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <ol className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
            {[
              "Open a private (incognito) window, so you stay signed in here.",
              "Sign in there with this email.",
              "The code arrives in your chats here. Enter it there.",
            ].map((step, index) => (
              <li
                key={step}
                className="flex items-start gap-2.5 text-xs leading-relaxed text-(--text-secondary)"
              >
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-(--accent)/12 text-[11px] font-bold text-(--accent-ink,var(--accent))">
                  {index + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm sm:pl-12">
          <Button
            elevation="flat"
            motion="static"
            disabled={request.isPending || unavailable !== null}
            onClick={() => void ask()}
          >
            <SignIn size={16} weight="bold" aria-hidden="true" />
            {request.isPending
              ? "Asking…"
              : ready
                ? "Sign in again"
                : "Sign in as this TA"}
          </Button>
          {ready ? (
            <span className="text-xs text-(--muted)">
              Time&apos;s up. Codes go to the learner again.
            </span>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="m-0 mt-2 text-sm text-rose-500">
          {error}
        </p>
      ) : null}
    </section>
  );
}

interface PickedLearner {
  userId: string;
  name: string;
}

function RelinkPicker({
  excludeUserIds,
  pending,
  onPick,
  onCancel,
}: {
  excludeUserIds: readonly string[];
  pending: boolean;
  onPick: (learner: PickedLearner) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const search = useTeamUserSearch(deferred);
  const users = (search.data?.users ?? []).filter(
    (user) => !excludeUserIds.includes(user.userId),
  );

  return (
    <div className={`mt-2 ${card}`}>
      <label
        className={`flex h-10 items-center gap-2.5 rounded-lg border px-3 transition-colors focus-within:border-(--accent) ${line}`}
      >
        <span className="sr-only">Find a learner</span>
        <MagnifyingGlass
          size={15}
          aria-hidden="true"
          className="shrink-0 text-(--muted)"
        />
        <input
          type="search"
          value={query}
          autoFocus
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Learner's name, username or email"
          className="min-w-0 flex-1 bg-transparent text-sm text-(--text) placeholder:text-(--muted) focus:outline-none"
        />
      </label>
      {users.length > 0 ? (
        <ul className="m-0 mt-2 list-none p-0">
          {users.map((user) => (
            <li key={user.userId}>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  onPick({
                    userId: user.userId,
                    name: user.name || user.username || user.email,
                  })
                }
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-(--hover) disabled:cursor-wait disabled:opacity-60"
              >
                <PersonAvatar
                  name={user.name}
                  email={user.email}
                  avatarUrl={user.avatarUrl}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-(--text)">
                    {user.name || user.username}
                  </span>
                  <span className="block truncate text-xs text-(--muted)">
                    {user.email}
                  </span>
                </span>
                <span className="text-xs font-semibold text-(--accent-ink,var(--accent))">
                  Link
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : deferred.trim().length >= 2 && search.isSuccess ? (
        <p className="m-0 mt-2 text-xs text-(--muted)">
          Nobody matches “{deferred.trim()}”.
        </p>
      ) : null}
      <p className="m-0 mt-2 text-xs text-(--muted)">
        The TA is signed out, and its next code goes to this learner.
      </p>
      <button
        type="button"
        onClick={onCancel}
        className="mt-2 cursor-pointer text-xs font-semibold text-(--muted) hover:text-(--text)"
      >
        Cancel
      </button>
    </div>
  );
}

const REFUSAL_WORDS: Record<string, string> = {
  removed: "the account was removed",
  suspended: "the account is suspended",
  not_linked: "no learner is linked",
  main_deleted: "the learner's account was deleted",
};

function describeEvent(event: TaActivityEvent): string {
  const details = event.details as Record<string, unknown>;
  const by = event.actor?.displayName ? ` by ${event.actor.displayName}` : "";
  switch (event.action) {
    case "ta.created":
      return `TA account made${by}`;
    case "ta.updated":
      return `Name or picture changed${by}`;
    case "ta.relinked":
      return `Linked to another learner${by}`;
    case "ta.suspended":
      return `Suspended${by}`;
    case "ta.resumed":
      return `Resumed${by}`;
    case "ta.removed":
      return `Removed${by}`;
    case "ta.roles_changed":
      return `Roles changed${by}`;
    case "sign_in.admin_requested":
      return `Sign in as this TA asked${by}`;
    case "sign_in.code_sent":
      return details.toAdminUserId
        ? `Sign-in code sent to the chats of ${event.actor?.displayName ?? "an admin"}`
        : "Sign-in code sent to the learner's chats";
    case "sign_in.code_refused": {
      const reason = REFUSAL_WORDS[String(details.reason ?? "")];
      return reason
        ? `Sign-in code refused: ${reason}`
        : "Sign-in code refused";
    }
    case "sign_in.succeeded":
      return details.byAdminUserId
        ? `Signed in${by} (admin check)`
        : "Signed in";
    case "sign_in.failed":
      return "Sign-in failed";
    case "sign_in.blocked_provider":
      return `Tried to sign in with ${String(details.provider ?? "another provider")}`;
    case "discussion.thread_created":
      return "Posted in a discussion";
    case "discussion.thread_updated":
      return "Edited a post";
    case "discussion.thread_deleted":
      return "Deleted a post";
    case "discussion.reply_created":
      return "Replied in a discussion";
    case "discussion.reply_updated":
      return "Edited a reply";
    case "discussion.reply_deleted":
      return "Deleted a reply";
    default:
      return event.action;
  }
}

function ActivityList({ userId }: { userId: string }) {
  const activity = useTaActivity(userId);
  const events = activity.data?.pages.flatMap((page) => page.events) ?? [];

  if (activity.isPending) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className="h-12 animate-pulse rounded-lg bg-(--hover)"
          />
        ))}
      </div>
    );
  }
  if (!activity.data) {
    return (
      <LoadError
        compact
        subject="the activity"
        error={activity.error}
        onRetry={() => void activity.refetch()}
      />
    );
  }
  if (events.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-(--muted)">
        <ClockCounterClockwise size={16} aria-hidden="true" />
        Nothing yet.
      </p>
    );
  }

  return (
    <>
      <ul
        className={`m-0 list-none overflow-hidden rounded-xl border p-0 ${line}`}
      >
        {events.map((event) => (
          <li
            key={event.id}
            className={`flex items-start justify-between gap-3 border-b px-3.5 py-2.5 last:border-b-0 ${line}`}
          >
            <span className="min-w-0">
              <span className="block text-sm text-(--text)">
                {describeEvent(event)}
              </span>
              {event.userAgent || event.ipAddress ? (
                <span className="block truncate text-xs text-(--muted)">
                  {[
                    event.userAgent
                      ? formatSessionDevice(event.userAgent)
                      : null,
                    event.ipAddress,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : null}
            </span>
            <TimeAgo
              value={event.createdAt}
              className="shrink-0 text-xs text-(--muted)"
            />
          </li>
        ))}
      </ul>
      <InfiniteListEnd
        hasNextPage={Boolean(activity.hasNextPage)}
        isFetchingNextPage={activity.isFetchingNextPage}
        fetchNextPage={activity.fetchNextPage}
        isFetchNextPageError={activity.isFetchNextPageError}
        label="activity"
      />
    </>
  );
}
