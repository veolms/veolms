export const authKeys = {
  all: ["auth"] as const,
  me: () => [...authKeys.all, "me"] as const,
  publicProfiles: () => [...authKeys.all, "public-profile"] as const,
  publicProfile: (username: string) =>
    [...authKeys.publicProfiles(), username] as const,
  memberUsername: (username: string) =>
    [...authKeys.all, "member-username", username] as const,
  setupStatus: () => [...authKeys.all, "setup-status"] as const,
  config: () => [...authKeys.all, "config"] as const,
  phoneCodeStatus: (phoneNo: string, sentAt: number) =>
    [...authKeys.all, "phone-code-status", phoneNo, sentAt] as const,
  avatars: () => [...authKeys.all, "avatars"] as const,
  sessions: (userId?: string) =>
    userId
      ? ([...authKeys.all, "sessions", userId] as const)
      : ([...authKeys.all, "sessions"] as const),
};

export const AUTH_QUERY_KEYS = {
  me: authKeys.me(),
  avatars: authKeys.avatars(),
  sessions: authKeys.sessions(),
} as const;
