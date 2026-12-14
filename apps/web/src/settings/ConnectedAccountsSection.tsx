import { useState } from "react";
import { LinkBreakIcon as LinkBreak } from "@phosphor-icons/react/LinkBreak";
import { UserCircleIcon as UserCircle } from "@phosphor-icons/react/UserCircle";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import {
  useConnectedAccounts,
  useRemoveConnectedGoogleAccount,
} from "../services/auth";
import { SettingRow } from "./SettingsControls";

const ERROR_TEXT = "m-0 text-[0.72rem] leading-[1.4] text-(--danger,#f27991)";
const ROW_CLASS =
  "max-[480px]:[grid-template-columns:2rem_minmax(0,1fr)] max-[480px]:[&_.settings-row__control]:col-start-2 max-[480px]:[&_.settings-row__control]:justify-stretch max-[480px]:[&_.settings-action]:w-full";

/**
 * The sign-in methods linked to the account ("Google · ada@gmail.com ·
 * Remove"). Shown only while a Google account is linked. Removing one does
 * not sign anyone out: email codes and passkeys keep working, and signing
 * in with Google again links it anew.
 */
export function ConnectedAccountsSection({
  isAuthenticated,
}: {
  isAuthenticated: boolean;
}) {
  const accounts = useConnectedAccounts(isAuthenticated);
  const remove = useRemoveConnectedGoogleAccount();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const google = accounts.data?.accounts.find(
    (account) => account.provider === "google",
  );
  if (!google) return null;

  const confirmRemove = () => {
    setError(null);
    remove.mutate(undefined, {
      onSuccess: () => setConfirming(false),
      onError: () => {
        setConfirming(false);
        setError("Google could not be removed. Please try again.");
      },
    });
  };

  return (
    <section
      className="settings-section"
      aria-labelledby="sign-in-methods-heading"
    >
      <header className="settings-section__heading">
        <UserCircle size={20} weight="duotone" />
        <div>
          <h3 id="sign-in-methods-heading">Sign-in methods</h3>
          <p>Accounts you can use to sign in, besides your email.</p>
        </div>
      </header>

      <div className="settings-row-list">
        <SettingRow
          className={ROW_CLASS}
          icon={UserCircle}
          label={google.email ? `Google · ${google.email}` : "Google"}
          note="Removing it does not sign you out. You can still sign in with your email."
        >
          <button
            aria-busy={remove.isPending}
            className="settings-action settings-action--quiet"
            disabled={!isAuthenticated || remove.isPending}
            onClick={() => setConfirming(true)}
            type="button"
          >
            Remove
          </button>
        </SettingRow>
        {error ? (
          <p className={`${ERROR_TEXT} px-3.5 py-1`} role="alert">
            {error}
          </p>
        ) : null}
      </div>

      <ConfirmActionModal
        id="remove-google-modal"
        isOpen={confirming}
        isPending={remove.isPending}
        onClose={() => setConfirming(false)}
        onConfirm={confirmRemove}
        icon={LinkBreak}
        tone="danger"
        title="Remove Google sign-in?"
        description="You will no longer be able to sign in with this Google account until you use it again. Your email sign-in is not affected."
        cancelLabel="Cancel"
        confirmLabel="Remove"
        pendingLabel="Removing…"
      />
    </section>
  );
}
