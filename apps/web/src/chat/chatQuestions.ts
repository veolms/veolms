import type { Question } from "../shell/askFirst";

/** What the chats ask before doing it, the same from the list, the open chat
 * and its info. */
export const blockQuestion = (name: string): Question => ({
  title: `Block ${name}?`,
  description:
    "You two can no longer message each other here. You can unblock them later.",
  confirmLabel: "Block",
});

export const leaveGroupQuestion = (group: string): Question => ({
  title: `Leave ${group}?`,
  description:
    "You stop getting its messages. Someone in the group has to add you again.",
  confirmLabel: "Leave",
});
