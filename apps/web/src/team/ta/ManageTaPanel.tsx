import { ArrowsClockwiseIcon as ArrowsClockwise } from "@phosphor-icons/react/ArrowsClockwise";
import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { ClockCounterClockwiseIcon as ClockCounterClockwise } from "@phosphor-icons/react/ClockCounterClockwise";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { PauseCircleIcon as PauseCircle } from "@phosphor-icons/react/PauseCircle";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlayCircleIcon as PlayCircle } from "@phosphor-icons/react/PlayCircle";
import { SignInIcon as SignIn } from "@phosphor-icons/react/SignIn";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XIcon as X } from "@phosphor-icons/react/X";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import type {
  TaAccount,
  TaActivityEvent,
  TaAdminSignInResponse,
} from "@veolms/contracts";
import { useDeferredValue, useState, type ReactNode } from "react";
import { filterChipClassName } from "../../components/FilterChips";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { SlideOverFrame } from "../../components/SlideOverPanel";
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

const line = "border-(--border)";
const card = `rounded-xl border bg-(--card-surface) p-3.5 ${line}`;

type Tab = "account" | "activity";

/**
 * A TA account, as admins look after it: which learner gets its sign-in
 * codes, its roles and badge, suspending or removing it, and what it did.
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
        onClose={() => setEditingRoles(false)}
        setNotice={setNotice}
      />
    );
  }

  return (
    <SlideOverFrame
      label="TA account"
      onClose={onClose}
      className="max-w-[560px]"
    >
      <div className={`shrink-0 border-b px-6 pt-6 pb-4 ${line}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {account ? (
              <PersonAvatar
                name={account.displayName}
                email={account.email}
                avatarUrl={account.avatarUrl}
              />
            ) : (
              <span className="size-10 shrink-0 animate-pulse rounded-full bg-(--hover)" />
            )}
            <div className="min-w-0">
              <h2 className="truncate text-xl font-bold text-(--text)">
                {account?.displayName ?? "TA account"}
              </h2>
              <p className="truncate text-xs text-(--muted)">
                {account?.email ?? "Loading…"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)"
          >
            <X size={18} weight="bold" />
          </button>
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

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {query.isError ? (
          <p role="alert" className="text-sm text-rose-500">
            {query.error.message || "This TA account could not be loaded."}
          </p>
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
    </SlideOverFrame>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6 last:mb-0">
      <h3 className="mb-2 text-sm font-semibold text-(--text)">{title}</h3>
      {children}
    </section>
  );
}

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
    <>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {suspended ? (
          <StatusChip tone="warning">Suspended</StatusChip>
        ) : account.mainState !== "ok" ? (
          <StatusChip tone="danger">Can&apos;t sign in</StatusChip>
        ) : (
          <StatusChip tone="success">Active</StatusChip>
        )}
        <span className="text-xs text-(--muted)">
          Last sign-in: {formatLastActive(account.lastSignInAt)}
        </span>
      </div>

      <Section title="Sign-in codes go to">
        {account.main && account.mainState === "ok" ? (
          <div className={`flex items-center gap-3 ${card}`}>
            <PersonAvatar
              name={account.main.displayName}
              email={account.main.email ?? account.main.username}
              avatarUrl={account.main.avatarUrl}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-(--text)">
                {account.main.displayName}
              </span>
              <span className="block truncate text-xs text-(--muted)">
                @{account.main.username} · in their chats
              </span>
            </span>
            <ChatCircleDots
              size={18}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-(--accent)"
            />
          </div>
        ) : (
          <div
            className={`flex items-start gap-3 ${card} border-rose-500/30 bg-rose-500/5`}
          >
            <WarningCircle
              size={18}
              weight="bold"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-rose-500"
            />
            <p className="m-0 text-sm text-(--text)">
              {account.mainState === "deleted"
                ? "The learner's account was deleted, so the TA can't get sign-in codes. Link another learner."
                : "No learner is linked, so the TA can't get sign-in codes. Link one."}
            </p>
          </div>
        )}
        {canChange ? (
          relinking ? (
            <RelinkPicker
              excludeUserIds={[
                account.userId,
                ...(account.main ? [account.main.userId] : []),
              ]}
              pending={update.isPending}
              onCancel={() => setRelinking(false)}
              onPick={async (learner) => {
                const ok = await run(
                  { mainUserId: learner.userId },
                  `Sign-in codes now go to ${learner.name}. The TA was signed out.`,
                );
                if (ok) setRelinking(false);
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setRelinking(true)}
              className="mt-2 inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-(--accent) hover:underline"
            >
              <LinkSimple size={14} weight="bold" aria-hidden="true" />
              Link another learner
            </button>
          )
        ) : null}
      </Section>

      <Section title="Roles and badge">
        <div className={`flex flex-wrap items-center gap-3 ${card}`}>
          <span className="min-w-0 flex-1">
            <RoleChips roles={account.roles} />
            <span className="mt-1.5 block text-xs text-(--muted)">
              Badge:{" "}
              <span className={chipClassName}>{account.title || "TA"}</span>
              {account.hasExtraRoles
                ? " · signs in with two-factor verification"
                : null}
            </span>
          </span>
          {canChange ? (
            <button
              type="button"
              onClick={onEditRoles}
              className={secondaryButtonClassName}
            >
              <PencilSimple size={15} weight="bold" aria-hidden="true" />
              Edit
            </button>
          ) : null}
        </div>
      </Section>

      {canChange ? <AdminSignInSection account={account} /> : null}

      {canChange ? (
        <Section title="Name and picture">
          <div className={`flex flex-wrap items-center gap-3 ${card}`}>
            <p className="m-0 min-w-0 flex-1 text-xs text-(--muted)">
              The TA can&apos;t change its own profile. Copy the learner&apos;s
              current name and picture to it.
            </p>
            <button
              type="button"
              disabled={update.isPending || account.mainState !== "ok"}
              onClick={() =>
                void run(
                  { refreshFromMain: true },
                  "Name and picture copied from the learner.",
                )
              }
              className={secondaryButtonClassName}
            >
              <ArrowsClockwise size={15} weight="bold" aria-hidden="true" />
              Copy from learner
            </button>
          </div>
        </Section>
      ) : null}

      {error ? (
        <p role="alert" className="mb-4 text-sm text-rose-500">
          {error}
        </p>
      ) : null}

      {canChange || can("team.remove") ? (
        <div className={`flex flex-wrap gap-2 border-t pt-5 ${line}`}>
          {canChange ? (
            <button
              type="button"
              disabled={update.isPending}
              onClick={() =>
                void run(
                  { status: suspended ? "active" : "suspended" },
                  suspended
                    ? "The TA can sign in again."
                    : "Suspended. The TA was signed out and can't sign in.",
                )
              }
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
    </>
  );
}

/**
 * "Sign in as this TA": for 15 minutes the account's codes come to the
 * admin's own chats, so an admin can see the TA's chats and discussions as
 * the TA sees them. Not for an account holding more than the TA role.
 */
function AdminSignInSection({ account }: { account: TaAccount }) {
  const request = useRequestTaAdminSignIn();
  const [ready, setReady] = useState<TaAdminSignInResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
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
      setReady(await request.mutateAsync(account.userId));
    } catch (cause) {
      setError(
        (cause as { message?: string }).message ?? "Something went wrong.",
      );
    }
  };

  return (
    <Section title="Check what the TA did">
      <div className={card}>
        {ready ? (
          <>
            <p className="m-0 text-sm text-(--text)">
              For the next {ready.minutes} minutes, this account&apos;s sign-in
              codes come to <strong>your</strong> chats, not the learner&apos;s.
            </p>
            <ol className="mt-2 mb-0 list-decimal space-y-1 pl-5 text-xs text-(--muted)">
              <li>
                Open a private (incognito) window, so you stay signed in here.
              </li>
              <li>
                Sign in there with{" "}
                <span className="font-semibold text-(--text)">
                  {ready.email}
                </span>
                .
              </li>
              <li>The code arrives in your chats here. Copy it there.</li>
            </ol>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyTextToClipboard(ready.email)}
                className={secondaryButtonClassName}
              >
                <Copy size={15} weight="bold" aria-hidden="true" />
                Copy email
              </button>
              <button
                type="button"
                disabled={request.isPending}
                onClick={() => void ask()}
                className={secondaryButtonClassName}
              >
                <ArrowsClockwise size={15} weight="bold" aria-hidden="true" />
                Start again
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="m-0 min-w-0 flex-1 text-xs text-(--muted)">
              {unavailable ??
                "Sign in to this account to see its chats and discussions as the TA sees them. The code comes to your chats, and the activity log records it."}
            </p>
            <button
              type="button"
              disabled={request.isPending || unavailable !== null}
              onClick={() => void ask()}
              className={secondaryButtonClassName}
            >
              <SignIn size={15} weight="bold" aria-hidden="true" />
              {request.isPending ? "Asking…" : "Sign in as this TA"}
            </button>
          </div>
        )}
        {error ? (
          <p role="alert" className="mt-2 mb-0 text-sm text-rose-500">
            {error}
          </p>
        ) : null}
      </div>
    </Section>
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
  onPick: (learner: PickedLearner) => void | Promise<void>;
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
                  void onPick({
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
                <span className="text-xs font-semibold text-(--accent)">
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
  if (activity.isError) {
    return (
      <p role="alert" className="text-sm text-rose-500">
        {activity.error.message || "Activity could not be loaded."}
      </p>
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
        label="activity"
      />
    </>
  );
}
