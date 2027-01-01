import { CalendarPlusIcon as CalendarPlus } from "@phosphor-icons/react/CalendarPlus";
import { Button } from "../components/Button";
import {
  useCalendarConsent,
  useSetCalendarConsent,
} from "../services/workshops";

/**
 * Asked once: may we put your classes and meetings in your calendar? A yes
 * sends a calendar invitation with each one's email; change it any time in
 * Settings → Notifications.
 */
export function CalendarConsentPrompt({ enabled }: { enabled: boolean }) {
  const consent = useCalendarConsent(enabled);
  const save = useSetCalendarConsent();
  if (!enabled || consent.data?.autoAdd !== null || !consent.data) return null;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-(--accent)/25 bg-(--accent)/6 p-3.5 sm:flex-row sm:items-center">
      <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-(--accent)/12 text-(--accent-ink,var(--accent)) sm:flex">
        <CalendarPlus size={19} weight="bold" />
      </span>
      <p className="m-0 min-w-0 flex-1 text-[0.86rem] leading-5 text-(--text)">
        Add your classes and meetings to your calendar automatically?
        {save.error ? (
          <span role="alert" className="block text-rose-500">
            {save.error.message}
          </span>
        ) : null}
      </p>
      <div className="flex shrink-0 gap-2">
        <Button
          variant="quiet"
          className="h-9! px-3!"
          disabled={save.isPending}
          onClick={() => save.mutate(false)}
        >
          No thanks
        </Button>
        <Button
          className="h-9! px-3!"
          disabled={save.isPending}
          onClick={() => save.mutate(true)}
        >
          Yes, add them
        </Button>
      </div>
    </div>
  );
}
