import { FlagIcon as Flag } from "@phosphor-icons/react/Flag";
import { GlobeHemisphereEastIcon as Globe } from "@phosphor-icons/react/GlobeHemisphereEast";
import { PathIcon as Path } from "@phosphor-icons/react/Path";
import type {
  PaymentGatewaySettings,
  PaymentGatewayStatus,
  PaymentProvider,
} from "@veolms/contracts";
import { getApiError } from "../../lib/api-error";
import { useSavePaymentRouting } from "../../services/payment-gateways";
import {
  SettingRow,
  SETTINGS_SELECT_TRIGGER,
} from "../../settings/SettingsControls";
import { ThemedSelect, type ThemedSelectOption } from "../../ThemedSelect";
import { PaymentNote, ROW_CLASS, gatewayName } from "./paymentGatewayParts";

const AUTOMATIC = "automatic";
type Region = "domestic" | "international";

const REGIONS = [
  {
    region: "domestic",
    icon: Flag,
    label: "Payments from India",
    note: "Buyers who pay in rupees. Also anyone whose country isn't known.",
    saved: "Payments from India",
  },
  {
    region: "international",
    icon: Globe,
    label: "Payments from outside India",
    note: "Buyers abroad, who see and pay the dollar price where a course has one.",
    saved: "Payments from outside India",
  },
] as const;

/** Whether learners' payments may be given to it. */
function isSelectable(
  gateway: PaymentGatewayStatus,
  testGatewaysAllowed: boolean,
): boolean {
  return (
    gateway.connected &&
    (gateway.provider !== "payglocal" ||
      gateway.mode === "live" ||
      testGatewaysAllowed)
  );
}

/** Which gateway takes the payments of each region. */
export function PaymentRoutingSection({
  settings,
  setNotice,
}: {
  settings: PaymentGatewaySettings;
  setNotice?: (message: string) => void;
}) {
  const save = useSavePaymentRouting();
  const payGlocal = settings.gateways.find(
    (gateway) => gateway.provider === "payglocal",
  );

  const optionsFor = (region: Region): readonly ThemedSelectOption[] => [
    [
      AUTOMATIC,
      `Automatic (${gatewayName(settings.defaults[region])})`,
      { subtitle: "The server's own choice" },
    ],
    ...settings.gateways
      .filter((gateway) => isSelectable(gateway, settings.testGatewaysAllowed))
      .map((gateway): ThemedSelectOption => [
        gateway.provider,
        gatewayName(gateway.provider),
        gateway.mode === "test"
          ? { subtitle: "Test keys: no real money" }
          : undefined,
      ]),
  ];

  const choose = (region: Region, label: string, value: string) => {
    const provider = value === AUTOMATIC ? null : (value as PaymentProvider);
    save.mutate(
      { ...settings.routing, [region]: provider },
      {
        onSuccess: (next) =>
          setNotice?.(
            `${label} go to ${gatewayName(next.routing[region] ?? next.defaults[region])} from now on.`,
          ),
        onError: (error) => setNotice?.(getApiError(error).message),
      },
    );
  };

  return (
    <section
      className="settings-section"
      aria-labelledby="payment-routing-heading"
    >
      <header className="settings-section__heading mb-3">
        <Path size={20} weight="duotone" />
        <div>
          <h3 id="payment-routing-heading">Who takes which payments</h3>
          <p>
            Choose a gateway for each side. Changes apply to new payments;
            payments already started, and refunds, stay with the gateway that
            took them.
          </p>
        </div>
      </header>
      <div className="settings-row-list">
        {REGIONS.map(({ region, icon, label, note, saved }) => (
          <SettingRow
            key={region}
            className={ROW_CLASS}
            icon={icon}
            label={label}
            note={note}
          >
            <ThemedSelect
              triggerClassName={SETTINGS_SELECT_TRIGGER}
              id={`payment-routing-${region}`}
              ariaLabel={label}
              value={settings.routing[region] ?? AUTOMATIC}
              options={optionsFor(region)}
              disabled={save.isPending}
              onValueChange={(value) => choose(region, saved, value)}
            />
          </SettingRow>
        ))}
      </div>
      {payGlocal?.connected &&
      !isSelectable(payGlocal, settings.testGatewaysAllowed) ? (
        <div className="mt-3">
          <PaymentNote tone="warning">
            PayGlocal is connected with test keys, so it can&rsquo;t be chosen
            on this live site. Replace them with live keys to use it.
          </PaymentNote>
        </div>
      ) : null}
    </section>
  );
}
