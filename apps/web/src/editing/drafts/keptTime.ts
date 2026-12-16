const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** "2:41 pm" today; "8 Dec, 2:41 pm" on another day. */
export function keptTime(ms: number, now: number = Date.now()): string {
  const date = new Date(ms);
  const time = date
    .toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .replace(/\s?([AaPp])\.?\s?[Mm]\.?/u, (_match, letter: string) =>
      letter.toLowerCase() === "a" ? " am" : " pm",
    );
  if (sameDay(date, new Date(now))) return time;
  const day = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
  return `${day}, ${time}`;
}
