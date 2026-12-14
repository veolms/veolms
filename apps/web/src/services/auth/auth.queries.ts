import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  AuthUser,
  AuthConfigResponse,
  ConnectedAccountsResponse,
  CurrentUserResponse,
  PublicProfileResponse,
  SessionResponse,
  UserAvatarListResponse,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { withOfflineFallback } from "../../lib/offline-data";
import { readSessionCache, writeSessionCache } from "../../lib/session-cache";
import { authStore } from "../../store/auth.store";
import { authKeys } from "./auth.keys";
import { authService } from "./auth.service";
import { sendPendingSignInFailures } from "./sign-in-failures";
import { resetRegisteredInteractionState } from "../learning-interactions/interaction-reset-registry";

export function currentUserQueryOptions(queryClient: QueryClient) {
  return {
    queryKey: authKeys.me(),
    queryFn: async (): Promise<CurrentUserResponse> => {
      const generation = authStore.getWriteGeneration();
      // Offline, a plugin that keeps downloads may know who was signed in.
      const profile = await withOfflineFallback(
        async () => {
          const me = await authService.getMe();
          // The server answered: sign-in failures this browser kept from
          // when it could not reach it can be reported now.
          void sendPendingSignInFailures();
          return me;
        },
        (offline) => offline.currentUser(),
      );

      if (generation !== authStore.getWriteGeneration()) {
        // A logout/login write happened while this request was in flight.
        // Never let the old response restore a signed-out (or previous)
        // account. The mutation that changed auth state owns the cache now.
        return (
          queryClient.getQueryData<CurrentUserResponse>(authKeys.me()) ?? null
        );
      }

      if (profile) {
        authStore.setUser(profile, { refresh: true });
      } else {
        authStore.clearAuth();
        queryClient.removeQueries({ queryKey: authKeys.avatars() });
        resetRegisteredInteractionState();
      }

      return profile;
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
    // Run once even when the browser reports no network, so the offline
    // fallback above can answer instead of the query waiting forever.
    networkMode: "offlineFirst" as const,
  };
}

/** Keep cached public profile views in sync with the current user's saved profile. */
export function updatePublicProfileCacheFromUser(
  queryClient: QueryClient,
  user: AuthUser,
  previousUsername?: string | null,
) {
  const username = user.username.toLowerCase();
  const publicProfile: PublicProfileResponse = {
    username,
    displayName: user.displayName,
    avatarDataUrl: user.avatarDataUrl ?? null,
    avatarSrcSet: user.avatarSrcSet ?? [],
    bio: user.bio ?? null,
    email: user.emailPublic && user.emailVerified ? user.email : null,
    phoneNo: user.mobilePublic && user.mobileVerified ? user.phoneNo : null,
    linkedinUrl: user.linkedinPublic ? (user.linkedinUrl ?? null) : null,
    githubUrl: user.githubPublic ? (user.githubUrl ?? null) : null,
    websiteUrl: user.websitePublic ? (user.websiteUrl ?? null) : null,
  };

  const previous = previousUsername?.toLowerCase();
  if (previous && previous !== username) {
    queryClient.removeQueries({
      queryKey: authKeys.publicProfile(previous),
      exact: true,
    });
  }

  queryClient.setQueryData(authKeys.publicProfile(username), publicProfile);
  for (const [queryKey] of queryClient.getQueriesData({
    queryKey: authKeys.publicProfiles(),
  })) {
    const cachedUsername = queryKey[2];
    if (
      typeof cachedUsername === "string" &&
      cachedUsername.toLowerCase() === username
    ) {
      queryClient.setQueryData(queryKey, publicProfile);
    }
  }
}

// The sign-in settings are the deployment's own (today, which Google client
// to use) and the same for every visitor, so a tab asks for them once.
// v2: configs cached before `googleSignInAvailable` existed are not reused.
const AUTH_CONFIG_SESSION_KEY = "veolms-auth-config:v2";
const AUTH_CONFIG_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function isAuthConfig(value: unknown): value is AuthConfigResponse {
  if (!value || typeof value !== "object") return false;
  const { googleClientId, googleSignInAvailable } = value as Record<
    string,
    unknown
  >;
  return (
    (googleClientId === undefined || typeof googleClientId === "string") &&
    (googleSignInAvailable === undefined ||
      typeof googleSignInAvailable === "boolean")
  );
}

/**
 * Whether this academy can sign learners in with Google right now. A missing
 * config (still loading, or failed) or a missing field counts as unavailable.
 */
export function googleSignInAvailable(
  config: AuthConfigResponse | undefined,
): boolean {
  return config?.googleSignInAvailable === true;
}

async function loadAuthConfig(): Promise<AuthConfigResponse> {
  const saved = readSessionCache(
    AUTH_CONFIG_SESSION_KEY,
    AUTH_CONFIG_SESSION_MAX_AGE_MS,
    isAuthConfig,
  );
  if (saved) return saved.value;
  const config = await authService.getAuthConfig();
  writeSessionCache(AUTH_CONFIG_SESSION_KEY, config);
  return config;
}

/** The sign-in accounts (Google) linked to the signed-in account. */
export function useConnectedAccounts(enabled = true) {
  return useQuery<ConnectedAccountsResponse, ApiError>({
    queryKey: authKeys.connectedAccounts(),
    queryFn: () => authService.getConnectedAccounts(),
    enabled,
    retry: false,
  });
}

export function useAuthConfig() {
  return useQuery<AuthConfigResponse, ApiError>({
    queryKey: authKeys.config(),
    queryFn: loadAuthConfig,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function useCurrentUser() {
  const queryClient = useQueryClient();

  return useQuery<CurrentUserResponse, ApiError>(
    currentUserQueryOptions(queryClient),
  );
}

export function usePublicProfile(username?: string) {
  return useQuery<PublicProfileResponse, ApiError>({
    queryKey: authKeys.publicProfile(username ?? ""),
    queryFn: () => authService.getPublicProfile(username!),
    enabled: Boolean(username),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

/**
 * Names asked about in the same moment go in one request (see
 * `useMemberUsername`), 25 at most per request.
 */
const MEMBER_LOOKUP_BATCH = 25;
let pendingMemberLookups = new Map<
  string,
  { resolve: (member: boolean) => void; reject: (error: unknown) => void }[]
>();
let memberLookupTimer: ReturnType<typeof setTimeout> | null = null;

function flushMemberLookups() {
  const batch = pendingMemberLookups;
  pendingMemberLookups = new Map();
  memberLookupTimer = null;
  const names = [...batch.keys()];
  for (let start = 0; start < names.length; start += MEMBER_LOOKUP_BATCH) {
    const chunk = names.slice(start, start + MEMBER_LOOKUP_BATCH);
    authService.listExistingUsernames(chunk).then(
      (members) => {
        const found = new Set(members.map((name) => name.toLowerCase()));
        for (const name of chunk) {
          for (const waiter of batch.get(name) ?? []) {
            waiter.resolve(found.has(name));
          }
        }
      },
      (error: unknown) => {
        for (const name of chunk) {
          for (const waiter of batch.get(name) ?? []) waiter.reject(error);
        }
      },
    );
  }
}

function isMemberUsername(username: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const waiters = pendingMemberLookups.get(username) ?? [];
    waiters.push({ resolve, reject });
    pendingMemberLookups.set(username, waiters);
    memberLookupTimer ??= setTimeout(flushMemberLookups, 30);
  });
}

/**
 * Whether a word after "@" in a post is a member's username. Every
 * mention on screen is checked in one request that answers 200 whatever it
 * finds: looked up one profile at a time, each word that was not a member
 * came back 404, and a busy page ran into the profile lookup's rate limit.
 */
export function useMemberUsername(username?: string) {
  const name = username?.toLowerCase() ?? "";
  return useQuery<boolean, ApiError>({
    queryKey: authKeys.memberUsername(name),
    queryFn: () => isMemberUsername(name),
    enabled: Boolean(name),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function useSessions(options?: { enabled?: boolean; userId?: string }) {
  return useQuery<SessionResponse[], ApiError>({
    queryKey: authKeys.sessions(options?.userId),
    queryFn: () => authService.getSessions(),
    enabled: options?.enabled ?? true,
    staleTime: 30 * 1000,
    retry: false,
  });
}

export function useUserAvatars(options?: { enabled?: boolean }) {
  return useQuery<UserAvatarListResponse, ApiError>({
    queryKey: authKeys.avatars(),
    queryFn: () => authService.getAvatars(),
    enabled: options?.enabled ?? true,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
