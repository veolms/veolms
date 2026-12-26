import { WhatsappLogoIcon as WhatsApp } from "@phosphor-icons/react/WhatsappLogo";
import { Link } from "react-router";

import { getApiError } from "../lib/api-error";
import { useCurrentUser } from "../services/auth";
import {
  useSetWhatsAppOffers,
  useWhatsAppOffers,
} from "../services/whatsapp-marketing";
import { SettingRow, SettingsToggle } from "./SettingsControls";

/**
 * Settings › Notifications › Delivery: the student's own yes to WhatsApp
 * offers. Off until they turn it on, and only with a verified number.
 */
export function WhatsAppOffersRow() {
  const user = useCurrentUser().data;
  const verified = Boolean(user?.phoneNo && user.mobileVerified);
  const offers = useWhatsAppOffers({ enabled: verified });
  const update = useSetWhatsAppOffers();
  const failed = update.error ?? offers.error;

  return (
    <SettingRow
      icon={WhatsApp}
      label="WhatsApp offers"
      note={
        failed ? (
          getApiError(failed).message
        ) : !user || verified ? (
          "Receive offers and announcements on your WhatsApp number."
        ) : (
          <>
            Needs a verified number.{" "}
            <Link to="/settings/profile" className="font-semibold">
              Add your number
            </Link>
          </>
        )
      }
    >
      <SettingsToggle
        checked={verified && (offers.data?.agreed ?? false)}
        onChange={(agreed) => update.mutate({ agreed })}
        label="WhatsApp offers"
        disabled={!verified || offers.isPending || update.isPending}
      />
    </SettingRow>
  );
}
