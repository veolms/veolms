import type { NavigateTo } from "../../routing/navigation";

/** What every WhatsApp marketing screen takes, as the email screens do. */
export interface WhatsAppScreenProps {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}
