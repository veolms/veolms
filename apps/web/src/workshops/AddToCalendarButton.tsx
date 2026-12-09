import { CalendarPlusIcon as CalendarPlus } from "@phosphor-icons/react/CalendarPlus";
import { GoogleLogoIcon as GoogleLogo } from "@phosphor-icons/react/GoogleLogo";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  downloadIcs,
  googleCalendarUrl,
  type CalendarEvent,
} from "./calendarLinks";

/** One button: Google Calendar, or a file for Apple and Outlook. */
export function AddToCalendarButton({
  event,
  uid,
  compact = false,
  className = "",
}: {
  event: CalendarEvent;
  uid: string;
  /** Icon only (narrow bars). */
  compact?: boolean;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Add to calendar"
        className={`inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg bg-(--surface-strong) px-4 text-sm font-semibold text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${compact ? "w-10 px-0" : ""} ${className}`}
      >
        <CalendarPlus size={17} weight="bold" aria-hidden="true" />
        {compact ? null : "Add to calendar"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 min-w-0">
        <DropdownMenuItem
          onClick={() =>
            window.open(googleCalendarUrl(event), "_blank", "noopener")
          }
        >
          <GoogleLogo size={18} aria-hidden="true" />
          Google Calendar
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => downloadIcs(event, uid)}>
          <DownloadSimple size={18} aria-hidden="true" />
          Apple or Outlook (.ics)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
