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
      note={
        consent.isError && !consent.data ? (
          <>
            Couldn&apos;t load this setting.{" "}
            <button
              type="button"
              onClick={() => void consent.refetch()}
              className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-(--accent-ink) hover:underline"
            >
              Try again
            </button>
          </>
        ) : save.isError ? (
          "Couldn't save this. Try again."
        ) : (
          "Live classes and meetings arrive as calendar invites."
        )
      }
    >
      <SettingsToggle
        checked={consent.data?.autoAdd === true}
        onChange={(enabled) => save.mutate(enabled)}
        label="Add classes to my calendar"
        disabled={!consent.data || save.isPending}
      />
    </SettingRow>
  );
}
