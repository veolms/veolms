import { CalendarIcon as Calendar } from "@phosphor-icons/react/Calendar";
import { MoonIcon as Moon } from "@phosphor-icons/react/Moon";
import { SunIcon as Sun } from "@phosphor-icons/react/Sun";
import { TimerIcon as Timer } from "@phosphor-icons/react/Timer";
import type { Icon } from "@phosphor-icons/react";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Midnight at the start of a day, `plus` days from the day of `from`. */
export function dayStart(from: Date | number, plus = 0): Date {
  const date = new Date(from);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + plus);
  return date;
}

function at(plus: number, hours: number): Date {
  const date = dayStart(Date.now(), plus);
  date.setHours(hours);
  return date;
}

/** Whole days from today: 0 is today, 1 tomorrow. */
export function daysFromToday(date: Date): number {
  return Math.round((+dayStart(date) - +dayStart(Date.now())) / DAY);
}

export interface QuickTime {
  label: string;
  Icon: Icon;
  at: Date;
}

/** The five quick choices, as they make sense at this moment. */
export function quickTimes(): QuickTime[] {
  const now = new Date();
  const hours = now.getHours();
  const inAnHour = new Date(
    Math.ceil((+now + 60 * MINUTE) / (5 * MINUTE)) * 5 * MINUTE,
  );
  const toMonday = (8 - now.getDay()) % 7 || 7;
  const all: (QuickTime | false)[] = [
    { label: "In 1 hour", Icon: Timer, at: inAnHour },
    hours < 7 && { label: "This morning", Icon: Sun, at: at(0, 9) },
    hours < 18 && { label: "This evening", Icon: Moon, at: at(0, 20) },
    { label: "Tomorrow morning", Icon: Sun, at: at(1, 9) },
    { label: "Tomorrow evening", Icon: Moon, at: at(1, 20) },
    toMonday > 1 && {
      label: "Monday morning",
      Icon: Calendar,
      at: at(toMonday, 9),
    },
    { label: "In one week", Icon: Calendar, at: at(7, 9) },
  ];
  return all.filter((choice) => choice !== false).slice(0, 5);
}

/** The time chosen before is offered again while it is still to come. */
let lastChosen: Date | null = null;
export function rememberChosen(time: Date) {
  lastChosen = time;
}
export function firstChoice(): Date {
  if (lastChosen && +lastChosen > Date.now()) return lastChosen;
  return quickTimes().find((choice) => choice.label.includes("morning"))!.at;
}

/** "9:30 pm", "9.30pm", "21:30" or "9" as hours and minutes; else null. */
export function parseTime(text: string): [number, number] | null {
  const match = /^\s*(\d{1,2})(?:[:.\s]?(\d{2}))?\s*([ap])?\.?m?\.?\s*$/i.exec(
    text,
  );
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const half = match[3]?.toLowerCase();
  if (hours > 23 || minutes > 59) return null;
  if (half) {
    if (hours > 12 || hours === 0) return null;
    hours = (hours % 12) + (half === "p" ? 12 : 0);
  }
  return [hours, minutes];
}

/** "9:00 AM" */
export function clockText(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

function dayText(date: Date): string {
  const days = daysFromToday(date);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days > 1 && days < 7) {
    return date.toLocaleDateString("en-GB", { weekday: "long" });
  }
  const otherYear =
    date.getFullYear() !== new Date().getFullYear() && Math.abs(days) > 180;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(otherYear ? { year: "numeric" } : {}),
  });
}

/** "Tomorrow, 9:00 AM" */
export function whenText(date: Date): string {
  return `${dayText(date)}, ${clockText(date)}`;
}

/** "Sends tomorrow at 9:00 AM", "Sends on Friday at 5:00 PM" */
export function sendsText(date: Date): string {
  const days = daysFromToday(date);
  const day = dayText(date);
  const words = days === 0 || days === 1 ? day.toLowerCase() : `on ${day}`;
  return `Sends ${words} at ${clockText(date)}`;
}
