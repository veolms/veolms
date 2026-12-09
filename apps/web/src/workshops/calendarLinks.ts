/**
 * "Add to calendar" without any permission: a Google Calendar link, and an
 * .ics file (Apple Calendar, Outlook, and Google too) made in the browser.
 */
export interface CalendarEvent {
  title: string;
  startsAt: string;
  endsAt: string;
  /** Where to join: an absolute link to the class page. */
  url: string;
  details?: string;
}

function stamp(iso: string): string {
  return new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

export function googleCalendarUrl(event: CalendarEvent): string {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${stamp(event.startsAt)}/${stamp(event.endsAt)}`,
    details: [event.details, `Join: ${event.url}`].filter(Boolean).join("\n\n"),
    location: event.url,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

export function icsFile(event: CalendarEvent, uid: string): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//VeoLMS//Classes//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(event.startsAt)}`,
    `DTEND:${stamp(event.endsAt)}`,
    `SUMMARY:${escapeText(event.title)}`,
    `DESCRIPTION:${escapeText([event.details, `Join: ${event.url}`].filter(Boolean).join("\n\n"))}`,
    `LOCATION:${escapeText(event.url)}`,
    `URL:${event.url}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT15M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(event.title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

export function downloadIcs(event: CalendarEvent, uid: string): void {
  const blob = new Blob([icsFile(event, uid)], {
    type: "text/calendar;charset=utf-8",
  });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `${event.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "event"}.ics`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** The class page as an absolute link. */
export function absoluteClassUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}
