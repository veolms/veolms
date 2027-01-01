import { teamKeys } from "../team/team.keys";

/** Under the team's keys: any team change refreshes TA accounts too. */
export const taAccountKeys = {
  all: [...teamKeys.all, "ta-accounts"] as const,
  list: () => [...taAccountKeys.all, "list"] as const,
  ofMain: (mainUserId: string) =>
    [...taAccountKeys.all, "of-main", mainUserId] as const,
  one: (userId: string) => [...taAccountKeys.all, "one", userId] as const,
  activity: (userId: string) =>
    [...taAccountKeys.all, "activity", userId] as const,
};

export const noticesSenderKeys = {
  all: ["chat", "notices-sender"] as const,
};
