import type { LiveState } from "./live.ts";

/** What each state of the live stream adds after who is signed in. */
const LIVE_WORDS: Partial<Record<LiveState, string>> = {
  live: " Up to date.",
  reconnecting: " Connecting again. Your work is kept on this computer.",
  unavailable: " Press Refresh in the course list to see new progress.",
};

/** The one status bar item and the plain-text lines of its hover card. */
export function homeItem(i: {
  icon: string;
  name: string;
  userName?: string;
  live: LiveState;
  today?: { short: string; long: string };
}): { text: string; lines: string[]; signedIn: boolean } {
  if (i.userName === undefined || i.live === "signed-out")
    return {
      text: `${i.icon} Sign in`,
      lines: [`Sign in to ${i.name}`],
      signedIn: false,
    };
  return {
    text: `${i.icon} ${i.today?.short ?? i.name}`,
    lines: [
      ...(i.today ? [i.today.long] : []),
      `Signed in as ${i.userName}.${LIVE_WORDS[i.live] ?? ""}`,
    ],
    signedIn: true,
  };
}
