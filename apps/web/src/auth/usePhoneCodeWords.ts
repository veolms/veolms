import { usePublicPlatformSettings } from "../services/platform";

/**
 * Whether every phone code goes on WhatsApp (the academy's choice, from the
 * public settings), so the screens ask for a "WhatsApp number" instead of a
 * mobile number, and say the code comes on WhatsApp.
 */
export function usePhoneCodeWords() {
  const { data } = usePublicPlatformSettings();
  const whatsapp = data?.phoneCodes === "whatsapp";
  return {
    whatsapp,
    /** "WhatsApp number" or "mobile number", for the middle of a sentence. */
    number: whatsapp ? "WhatsApp number" : "mobile number",
    /** "WhatsApp number" or "Mobile number", to start a label or title. */
    Number: whatsapp ? "WhatsApp number" : "Mobile number",
    /** " on WhatsApp" after "We sent a 6-digit code", or nothing. */
    onWhatsApp: whatsapp ? " on WhatsApp" : "",
  };
}
