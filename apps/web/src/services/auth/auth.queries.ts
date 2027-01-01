import {
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  AuthUser,
  AuthConfigResponse,
  CurrentUserResponse,
  PhoneCodeStatusResponse,
  PublicProfileResponse,
  SessionResponse,
  UserAvatarListResponse,
  SetupStatusResponse,
} from "@veolms/contracts";
import { getOfflineDataProvider } from "@veolms/web-core";
import type { ApiError } from "../../lib/api-error";
import { getConnectionState, subscribeConnection } from "../../lib/connection";
import {
  isNetworkFailure,
  noteAnsweredFromDevice,
  OFFLINE_FALLBACK_META,
  withOfflineFallback,
} from "../../lib/offline-data";
import { readSessionCache, writeSessionCache } from "../../lib/session-cache";
import { restoreOfflinePages } from "../offlinePageCopies";
import { forgetOfflinePages } from "../../store/accountBrowserState";
import { authStore } from "../../store/auth.store";
import { authKeys } from "./auth.keys";
import { authService } from "./auth.service";
import { takeHeadStarted } from "./currentUserHeadStart";
import { sendPendingSignInFailures } from "./sign-in-failures";
import { resetRegisteredInteractionState } from "../learning-interactions/interaction-reset-registry";

/**
 * A different account than the one last signed in on this page. Whatever was
 * cached for the previous account (enrolments, orders, the code of a coding
 * question) must not be shown to this one while it is still considered fresh.
 */
export function forgetPreviousAccount(
  queryClient: QueryClient,
  userId: string,
  previousUserId = authStore.getLastSignedInUserId(),
) {
  if (previousUserId && previousUserId !== userId) {
    forgetOfflinePages();
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== authKeys.all[0],
    });
  }
}

/** The server's answer that came after the device's had been taken. */
let lateMe: Promise<CurrentUserResponse> | null = null;

/** Settles once the server takes long to answer, or cannot be reached. */
const whenSilent = () =>
  new Promise<void>((resolve) => {
    if (getConnectionState() !== "online") return resolve();
    const unsubscribe = subscribeConnection(() => {
      if (getConnectionState() === "online") return;
      unsubscribe();
      resolve();
    });
  });

/**
 * The server says who is signed in. While it does not answer, the device
 * does, so that the page opens; what the server says then still counts.
 */
async function askWhoIsSignedIn(
  queryClient: QueryClient,
): Promise<CurrentUserResponse> {
  const late = lateMe;
  lateMe = null;
  if (late) return late;
  const asked = (async () => {
    // Any auth write since the page opened makes the head's answer old.
    const early = await takeHeadStarted("currentUser");
    const me = early === undefined ? await authService.getMe() : early;
    // The server answered: sign-in failures this browser kept from
    // when it could not reach it can be reported now.
    void sendPendingSignInFailures();
    return me;
  })();
  if (!getOfflineDataProvider()) return asked;
  const silent = Symbol();
  const first = await Promise.race([asked, whenSilent().then(() => silent)]);
  if (first !== silent) return first as CurrentUserResponse;
  const kept = await keptUser(queryClient);
  if (!kept) return asked;
  const settled = (error?: unknown) => {
    // Without the internet it is asked again once that is back.
    if (isNetworkFailure(error)) return;
    // Signed out here meanwhile: an answer from before that is void.
    if (authStore.getState().user?.id !== kept.id) return;
    lateMe = asked;
    void queryClient.invalidateQueries({ queryKey: authKeys.me() });
  };
  asked.then(() => settled(), settled);
  noteAnsweredFromDevice();
  return kept;
}

/** Who was signed in, and with it what their pages last showed. */
async function keptUser(
  queryClient: QueryClient,
): Promise<CurrentUserResponse> {
  const kept = (await getOfflineDataProvider()
    ?.currentUser()
    .catch(() => null)) as CurrentUserResponse | undefined;
  if (kept) await restoreOfflinePages(queryClient, kept.id);
  return kept ?? null;
}

export function currentUserQueryOptions(queryClient: QueryClient) {
  return {
    queryKey: authKeys.me(),
    queryFn: async (): Promise<CurrentUserResponse> => {
      const generation = authStore.getWriteGeneration();
      // Offline, a plugin that keeps downloads may know who was signed in.
      const profile = await withOfflineFallback(
        () => askWhoIsSignedIn(queryClient),
        () => keptUser(queryClient),
      );

      if (generation !== authStore.getWriteGeneration()) {
        // A logout/login write happened while this request was in flight.
        // Never let the old response restore a signed-out (or previous)
        // account. The mutation that changed auth state owns the cache now.
        const cached =
          queryClient.getQueryData<CurrentUserResponse>(authKeys.me()) ?? null;
        // Unless the write was a check like this one, cancelled after it found
        // another account: then the cache still holds the previous one.
        const current = authStore.getState().user?.id;
        return profile?.id === current && cached?.id !== current
          ? profile
          : cached;
      }

      if (profile) {
        const previousUserId = authStore.getLastSignedInUserId();
        authStore.setUser(profile, { refresh: true });
        // Another account signed in from another tab. After `setUser`: a page
        // this takes down must not save its work as the new account's.
        forgetPreviousAccount(queryClient, profile.id, previousUserId);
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
    meta: OFFLINE_FALLBACK_META,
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
    id: user.id,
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
const AUTH_CONFIG_SESSION_KEY = "veolms-auth-config:v1";
const AUTH_CONFIG_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function isAuthConfig(value: unknown): value is AuthConfigResponse {
  if (!value || typeof value !== "object") return false;
  const { googleClientId } = value as Record<string, unknown>;
  return googleClientId === undefined || typeof googleClientId === "string";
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

export function useAuthConfig() {
  return useQuery<AuthConfigResponse, ApiError>({
    queryKey: authKeys.config(),
    queryFn: loadAuthConfig,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

/** Which setup step to show is the server's answer, asked again each visit. */
export function useSetupStatus() {
  return useQuery<SetupStatusResponse, ApiError>({
    queryKey: authKeys.setupStatus(),
    queryFn: () => authService.getSetupStatus(),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnReconnect: false,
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
 * `useFirstMember`), 25 at most per request.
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
 * The first of `usernames` that is a member's: who an "@name" in a post
 * means, given the names it can be read as (`findMentions`). Undefined until
 * that is known, and when none is. Every
 * mention on screen is checked in one request that answers 200 whatever it
 * finds: looked up one profile at a time, each word that was not a member
 * came back 404, and a busy page ran into the profile lookup's rate limit.
 */
export function useFirstMember(
  usernames: readonly string[],
): string | undefined {
  const answers = useQueries({
    queries: usernames.map((name) => ({
      queryKey: authKeys.memberUsername(name),
      queryFn: () => isMemberUsername(name),
      staleTime: 5 * 60 * 1000,
      retry: false,
    })),
  });
  // A longer name not answered yet may still be the one.
  const first = answers.findIndex((answer) => answer.data !== false);
  return answers[first]?.data ? usernames[first] : undefined;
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

/** How long the dialog keeps asking whether a WhatsApp code arrived. */
const PHONE_CODE_STATUS_WATCH_MS = 2 * 60_000;

/**
 * Whether the WhatsApp code just sent to `phoneNo` arrived: asked every few
 * seconds until WhatsApp says it was delivered, read or failed, for two
 * minutes at most. Off (`enabled: false`) for SMS codes.
 */
export function usePhoneCodeStatus(
  phoneNo: string,
  sentAt: number,
  enabled: boolean,
) {
  return useQuery<PhoneCodeStatusResponse, ApiError>({
    queryKey: authKeys.phoneCodeStatus(phoneNo, sentAt),
    queryFn: () => authService.getPhoneCodeStatus(phoneNo),
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      const settled =
        status === "delivered" || status === "read" || status === "failed";
      return settled || Date.now() - sentAt > PHONE_CODE_STATUS_WATCH_MS
        ? false
        : 4_000;
    },
  });
}
