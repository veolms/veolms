import { CalendarPlusIcon as CalendarPlus } from "@phosphor-icons/react/CalendarPlus";
import {
  useCalendarConsent,
  useSetCalendarConsent,
} from "../services/workshops";
import { SettingRow, SettingsToggle } from "./SettingsControls";

/** Classes and meetings go into the learner's calendar by email invite. */
export function CalendarInvitesRow() {
  const consent = useCalendarConsent();
  const save = useSetCalendarConsent();
  return (
    <SettingRow
      icon={CalendarPlus}
      label="Add classes to my calendar"
      note="Live classes and meetings arrive as calendar invites."
    >
      <SettingsToggle
        checked={consent.data?.autoAdd === true}
        onChange={(enabled) => save.mutate(enabled)}
        label="Add classes to my calendar"
        disabled={consent.isPending || save.isPending}
      />
    </SettingRow>
  );
}
