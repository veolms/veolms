import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { XIcon as X } from "@phosphor-icons/react/X";
import { TA_DISPLAY_NAME_MAX_LENGTH, type TaAccount } from "@veolms/contracts";
import { useId, useState } from "react";
import { Button } from "../../components/Button";
import { SlideOverFrame } from "../../components/SlideOverPanel";
import {
  useCreateTaAccount,
  useTaAccountOfLearner,
} from "../../services/ta-accounts";
import type { ToastMessage } from "../../ToastNotification";
import { RolePicker } from "../RolePicker";
import { looksLikeEmail } from "../teamFormat";
import {
  FieldLabel,
  inputClassName,
  PersonAvatar,
  secondaryButtonClassName,
} from "../TeamBits";

export interface TaLearner {
  userId: string;
  name: string;
  username: string;
  email: string | null;
  avatarUrl: string | null;
}

const line = "border-(--border)";

/**
 * Make a learner a TA (from their student page): a second account with its
 * own staff email and the TA role. Its sign-in codes go to this learner's
 * chats, never to that email. More roles may be given now or later.
 */
export function MakeTaPanel({
  learner,
  onClose,
  onCreated,
  setNotice,
}: {
  learner: TaLearner;
  onClose: () => void;
  onCreated?: (account: TaAccount) => void;
  setNotice?: (message: ToastMessage) => void;
}) {
  const ids = useId();
  const ofMain = useTaAccountOfLearner(learner.userId);
  const create = useCreateTaAccount();
  const [email, setEmail] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(learner.name);
  const [extraRoleIds, setExtraRoleIds] = useState<string[]>([]);
  const [showRoles, setShowRoles] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The suggested address fills the field once it arrives; typing wins.
  const shownEmail = email ?? ofMain.data?.suggestedEmail ?? "";
  const trimmedEmail = shownEmail.trim().toLowerCase();
  const emailValid = looksLikeEmail(trimmedEmail);
  const sameAsLearner =
    Boolean(learner.email) && trimmedEmail === learner.email?.toLowerCase();
  const canSave =
    emailValid &&
    !sameAsLearner &&
    displayName.trim().length > 0 &&
    !create.isPending;

  const save = async () => {
    if (!canSave) return;
    setError(null);
    try {
      const { account } = await create.mutateAsync({
        mainUserId: learner.userId,
        email: trimmedEmail,
        displayName: displayName.trim(),
        extraRoleIds,
      });
      setNotice?.({
        type: "success",
        message: `${account.email} is a TA account now. Its sign-in codes go to ${learner.name}'s chats.`,
      });
      onCreated?.(account);
      onClose();
    } catch (cause) {
      setError(
        (cause as { message?: string }).message ?? "Something went wrong.",
      );
    }
  };

  return (
    <SlideOverFrame label="Make TA" onClose={onClose} className="max-w-[560px]">
      <div className={`shrink-0 border-b px-6 pt-6 pb-5 ${line}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-(--text)">Make TA</h2>
            <p className="mt-1 text-xs text-(--muted)">
              A separate staff sign-in that answers learners in Discussions.
            </p>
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
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <p className="mb-2 text-sm font-semibold text-(--text)">Learner</p>
        <div
          className={`flex items-center gap-3 rounded-xl border bg-(--card-surface) p-3.5 ${line}`}
        >
          <PersonAvatar
            name={learner.name}
            email={learner.email ?? learner.username}
            avatarUrl={learner.avatarUrl}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-(--text)">
              {learner.name}
            </span>
            <span className="block truncate text-xs text-(--muted)">
              @{learner.username}
            </span>
          </span>
        </div>
        <p className="mt-2 flex items-start gap-2 text-xs text-(--muted)">
          <ChatCircleDots
            size={15}
            weight="bold"
            aria-hidden="true"
            className="mt-px shrink-0 text-(--accent-ink,var(--accent))"
          />
          <span>
            Sign-in codes for the TA account arrive in this learner&apos;s
            chats, never by email.
          </span>
        </p>

        <div className="mt-6">
          <FieldLabel
            htmlFor={`${ids}-email`}
            hint="The TA signs in with this address. No mail is sent to it."
          >
            TA email
          </FieldLabel>
          <input
            id={`${ids}-email`}
            type="email"
            inputMode="email"
            autoComplete="off"
            value={shownEmail}
            onChange={(event) => setEmail(event.target.value)}
            placeholder={ofMain.isPending ? "Loading…" : "name@academy.com"}
            className={inputClassName}
          />
          {sameAsLearner ? (
            <p className="mt-1.5 text-xs text-rose-500">
              Use a new address, not the learner&apos;s own email.
            </p>
          ) : null}
        </div>

        <div className="mt-5">
          <FieldLabel
            htmlFor={`${ids}-name`}
            hint="Shown on the TA's answers. The learner's picture is used too."
          >
            Name
          </FieldLabel>
          <input
            id={`${ids}-name`}
            type="text"
            maxLength={TA_DISPLAY_NAME_MAX_LENGTH}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            className={inputClassName}
          />
        </div>

        <div className="mt-6">
          <p className="text-sm font-semibold text-(--text)">
            What a TA can do
          </p>
          <ul className="mt-2 mb-0 list-disc space-y-1 pl-5 text-xs text-(--muted)">
            <li>Watch every published course</li>
            <li>Read and answer every learner&apos;s questions and comments</li>
            <li>Nothing else: no drafts, admin pages, orders or students</li>
          </ul>
          {showRoles ? (
            <div className="mt-4">
              <p className="mb-2 text-sm font-semibold text-(--text)">
                More roles
              </p>
              <RolePicker
                selected={extraRoleIds}
                onChange={setExtraRoleIds}
                idPrefix={`${ids}-role`}
              />
              <p className="mt-2 text-xs text-(--muted)">
                With another role the TA signs in with two-factor verification.
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowRoles(true)}
              className="mt-3 cursor-pointer text-xs font-semibold text-(--accent-ink,var(--accent)) hover:underline"
            >
              Give more roles
            </button>
          )}
        </div>

        {error ? (
          <p role="alert" className="mt-4 text-sm text-rose-500">
            {error}
          </p>
        ) : null}
      </div>

      <div
        className={`flex shrink-0 items-center justify-end gap-2 border-t px-6 py-4 ${line}`}
      >
        <button
          type="button"
          className={secondaryButtonClassName}
          onClick={onClose}
        >
          Cancel
        </button>
        <Button
          elevation="flat"
          motion="static"
          disabled={!canSave}
          onClick={() => void save()}
        >
          {create.isPending ? "Creating…" : "Make TA"}
        </Button>
      </div>
    </SlideOverFrame>
  );
}
