import { usePublicPlatformSettings } from "../services/platform";

/**
 * Whether every phone code goes on WhatsApp (the academy's choice, from the
 * public settings), so the screens ask for a "WhatsApp number" instead of a
 * phone number.
 */
export function usePhoneCodeWords() {
  const { data } = usePublicPlatformSettings();
  return { whatsapp: data?.phoneCodes === "whatsapp" };
}
