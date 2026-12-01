import { useState } from "react";
import { CreditCardIcon as CreditCard } from "@phosphor-icons/react/CreditCard";
import { GlobeHemisphereWestIcon as Globe } from "@phosphor-icons/react/GlobeHemisphereWest";
import { PlugsIcon as Plugs } from "@phosphor-icons/react/Plugs";
import type { PaymentGatewayStatus } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import {
  useCheckPayGlocal,
  useDisconnectPayGlocal,
  usePaymentGatewaySettings,
} from "../../services/payment-gateways";
import { SettingRow, StatusNote } from "../../settings/SettingsControls";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { PlatformSettingsStatus } from "../PlatformSettingsStatus";
import { PayGlocalConnectForm } from "./PayGlocalConnectForm";
import { PaymentRoutingSection } from "./PaymentRoutingSection";
import {
  CopyValue,
  NumberedSteps,
  PaymentNote,
  ROW_CLASS,
  gatewayName,
} from "./paymentGatewayParts";

const SUPPORT_EMAIL = "merchant.support@payglocal.in";

const CONNECT_STEPS = [
  "Sign in to PayGlocal's test dashboard first (gcc.uat.payglocal.in). It has its own login, Merchant ID and keys: ask PayGlocal for them. Any address without “uat” in it, such as dashboard.payglocal.in, gives live ones.",
  "Merchant ID: open the profile menu, My Account, then TID Details.",
  "Public key: open Configure, Key Management System, and download “PayGlocal Common Certificate”.",
  "Private key: on the same page choose the key type RSA, press Generate RSA Key, and download it. Keep the file safe: it can be downloaded only once.",
  "Add them below. The key IDs are filled in from the file names.",
] as const;

const CHECK_RESULTS = {
  ok: "PayGlocal accepted the keys.",
  rejected:
    "PayGlocal didn't accept the keys. Replace them with the current ones.",
  unreachable: "PayGlocal couldn't be reached. Try again in a minute.",
} as const;

function modeLabel(mode: PaymentGatewayStatus["mode"]): string {
  return mode === "live" ? "Live" : mode === "test" ? "Test mode" : "Connected";
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

/** PayGlocal, once connected: how it stands, its notices, its keys. */
function PayGlocalConnected({
  gateway,
  inUse,
  setNotice,
}: {
  gateway: PaymentGatewayStatus;
  /** Payments of a region are given to it now. */
  inUse: boolean;
  setNotice?: (message: string) => void;
}) {
  const check = useCheckPayGlocal();
  const disconnect = useDisconnectPayGlocal();
  const [replacing, setReplacing] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const details = [
    gateway.account,
    gateway.connectedAt
      ? `connected ${formatDate(gateway.connectedAt)}${gateway.connectedBy ? ` by ${gateway.connectedBy}` : ""}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="grid min-w-0 gap-4">
      <div className="settings-row-list">
        <SettingRow
          className={ROW_CLASS}
          icon={Globe}
          label="PayGlocal connected"
          note={
            check.data
              ? CHECK_RESULTS[check.data.result]
              : check.isError
                ? getApiError(check.error).message
                : details
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <StatusNote>{modeLabel(gateway.mode)}</StatusNote>
            <Button
              variant="quiet"
              elevation="flat"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              {check.isPending ? <LoadingSpinnerIcon size={16} /> : null}
              Check connection
            </Button>
          </div>
        </SettingRow>
      </div>
      {!inUse ? (
        <PaymentNote>
          No payments go to PayGlocal yet. Choose it above, under “Who takes
          which payments”.
        </PaymentNote>
      ) : null}
      {gateway.webhookUrl ? (
        <div className="grid min-w-0 gap-3">
          <p className="m-0 text-[0.82rem] leading-5 text-(--text)">
            <strong>One more step:</strong> PayGlocal sets up payment notices
            for you. Email this to{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="font-semibold text-(--accent) hover:underline"
            >
              {SUPPORT_EMAIL}
            </a>
            . Until it is set, payments are still confirmed, only a few minutes
            later for buyers who close the page early.
          </p>
          <CopyValue label="Webhook address" value={gateway.webhookUrl} />
          <CopyValue
            label="Email to send"
            multiline
            value={`Hello,\nPlease set this webhook URL on our Merchant ID for all payment status updates:\n${gateway.webhookUrl}\nPlease also confirm that USD and INR payments are enabled on it, and UPI and net banking for INR.\nThank you`}
          />
          <p className="m-0 text-[0.78rem] leading-5 text-(--muted)">
            The return address needs no setting up: it is sent with each
            payment.
          </p>
        </div>
      ) : null}
      {replacing ? (
        <PayGlocalConnectForm
          replacing
          onCancel={() => setReplacing(false)}
          onConnected={() => {
            setReplacing(false);
            check.reset();
            setNotice?.(
              "PayGlocal's keys were replaced. Payments made with the old ones can still be refunded.",
            );
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="quiet"
            elevation="flat"
            onClick={() => setReplacing(true)}
          >
            Replace keys
          </Button>
          <Button
            variant="danger"
            elevation="flat"
            onClick={() => setConfirming(true)}
          >
            Disconnect
          </Button>
        </div>
      )}
      <ConfirmActionModal
        id="payglocal-disconnect"
        isOpen={confirming}
        isPending={disconnect.isPending}
        onClose={() => setConfirming(false)}
        onConfirm={() =>
          disconnect.mutate(undefined, {
            onSuccess: () => {
              setConfirming(false);
              setNotice?.("PayGlocal disconnected.");
            },
            onError: (error) => {
              setConfirming(false);
              setNotice?.(getApiError(error).message);
            },
          })
        }
        icon={Plugs}
        tone="danger"
        title="Disconnect PayGlocal?"
        description="It takes no new payments after this. Payments already made through it can still be checked and refunded here."
        cancelLabel="Keep connected"
        confirmLabel="Disconnect"
        pendingLabel="Disconnecting…"
      />
    </div>
  );
}

/**
 * Platform → Payments: which gateway takes the payments from India and from
 * outside it, and connecting PayGlocal. Keys are write-only: the page never
 * sees one again after it is saved.
 */
export function PlatformPaymentsTab({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const query = usePaymentGatewaySettings();
  const [connecting, setConnecting] = useState(false);
  const settings = query.data;

  if (!settings) {
    return (
      <PlatformSettingsStatus
        isError={query.isError}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const payGlocal = settings.gateways.find(
    (gateway) => gateway.provider === "payglocal",
  );
  const onServer = settings.gateways.filter(
    (gateway) => gateway.keysFrom === "server",
  );

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>Payments</h2>
          <p>
            The payment gateways your academy is paid through, and which one
            buyers in India and abroad pay with.
          </p>
        </div>
      </header>

      <PaymentRoutingSection settings={settings} setNotice={setNotice} />

      <section
        className="settings-section"
        aria-labelledby="payment-payglocal-heading"
      >
        <header className="settings-section__heading mb-3">
          <Globe size={20} weight="duotone" />
          <div>
            <h3 id="payment-payglocal-heading">PayGlocal</h3>
            <p>
              Cards and other ways to pay from around the world, and UPI, cards
              and net banking in India where your account has them.
            </p>
          </div>
        </header>
        {payGlocal?.connected ? (
          <PayGlocalConnected
            gateway={payGlocal}
            inUse={Object.values(settings.routing).includes("payglocal")}
            setNotice={setNotice}
          />
        ) : !settings.keysCanBeStored ? (
          <PaymentNote tone="warning">
            Payment keys can&rsquo;t be stored safely on this server yet: its
            encryption key (MFA_ENCRYPTION_KEY) is not set. Ask whoever runs the
            server to set it.
          </PaymentNote>
        ) : connecting ? (
          <div className="grid min-w-0 gap-5">
            <NumberedSteps steps={CONNECT_STEPS} />
            <PayGlocalConnectForm
              replacing={false}
              onCancel={() => setConnecting(false)}
              onConnected={() => {
                setConnecting(false);
                setNotice?.(
                  "PayGlocal connected. Choose the payments it takes.",
                );
              }}
            />
          </div>
        ) : (
          <div className="settings-row-list">
            <SettingRow
              className={ROW_CLASS}
              icon={Globe}
              label="Not connected"
              note="You need your PayGlocal Merchant ID and two key files."
            >
              <Button onClick={() => setConnecting(true)}>
                Connect PayGlocal
              </Button>
            </SettingRow>
          </div>
        )}
      </section>

      <section
        className="settings-section"
        aria-labelledby="payment-server-heading"
      >
        <header className="settings-section__heading mb-3">
          <CreditCard size={20} weight="duotone" />
          <div>
            <h3 id="payment-server-heading">Set up on the server</h3>
            <p>
              The keys of these are kept in the server&rsquo;s own settings and
              are changed there.
            </p>
          </div>
        </header>
        <div className="settings-row-list">
          {onServer.map((gateway) => (
            <SettingRow
              key={gateway.provider}
              icon={CreditCard}
              label={gatewayName(gateway.provider)}
              note={gateway.account ?? "Keys kept on the server."}
            >
              <StatusNote>
                {gateway.connected
                  ? modeLabel(gateway.mode)
                  : "Keys are not set"}
              </StatusNote>
            </SettingRow>
          ))}
        </div>
      </section>
    </div>
  );
}
