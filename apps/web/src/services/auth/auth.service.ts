import { api } from "../../lib/api-client";
import type {
  AvatarUploadContentType,
  AvatarUploadPresignRequest,
  AvatarUploadPresignResponse,
  AuthMessageResponse,
  ActiveSessionsVerificationRequest,
  ActiveSessionsVerificationResponse,
  SendActiveSessionsVerificationRequest,
  SendActiveSessionsVerificationResponse,
  BackupCodesResponse,
  ConnectedAccountsResponse,
  CurrentUserResponse,
  EmailVerificationSendRequest,
  EmailVerificationVerifyRequest,
  AuthConfigResponse,
  GoogleOneTapLoginRequest,
  GoogleOneTapNonceResponse,
  LoginRequest,
  LoginResponse,
  OauthLinkChallengeResponse,
  OauthLinkConfirmRequest,
  OauthLoginRequest,
  OauthUrlRequest,
  OauthUrlResponse,
  OtpSendRequest,
  OtpSendResponse,
  PhoneVerificationSendRequest,
  PhoneVerificationVerifyRequest,
  PasskeyAuthenticationOptionsResponse,
  PasskeyRegisterVerifyResponse,
  PasskeyRegistrationOptionsResponse,
  ProfileUpdateRequest,
  PublicProfileResponse,
  RegisterRequest,
  SessionResponse,
  SignInFailureReportRequest,
  UserAvatarListResponse,
  TotpEnableRequest,
  TotpVerifyRequest,
  UserProfileResponse,
} from "@veolms/contracts";
// This module is in the startup graph of every page, so it must not import
// zod or any schema module statically. Plain rules come from the
// dependency-free avatar-rules subpath; the response schemas used by the
// passkey/session/profile flows below are imported dynamically inside those
// async calls, which keeps the validation identical while zod loads only
// when one of them actually runs.
import {
  DICEBEAR_BASE_URL,
  isAvatarUploadContentType,
} from "@veolms/contracts/auth/avatar-rules";

/**
 * Whether a provider sign-in's answer is a link held for an email code (the
 * 202 answer) rather than a session. The client hands over only the body,
 * whose shape says it: a challenge, and no user.
 */
export function isOauthLinkChallenge(
  response: LoginResponse | OauthLinkChallengeResponse,
): response is OauthLinkChallengeResponse {
  return (
    !("user" in response) &&
    typeof (response as Partial<OauthLinkChallengeResponse>).challengeId ===
      "string" &&
    typeof (response as Partial<OauthLinkChallengeResponse>).maskedEmail ===
      "string"
  );
}

export interface TotpSetupResponse {
  secret: string;
  uri: string;
}

const AVATAR_CONTENT_TYPE_BY_EXTENSION: Record<
  string,
  AvatarUploadContentType
> = {
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

/** Handles browsers (especially mobile browsers) that leave File.type empty. */
export function resolveAvatarUploadContentType(
  file: Pick<File, "name" | "type">,
): AvatarUploadContentType | null {
  const declaredType = file.type.trim().toLowerCase();
  if (declaredType) {
    return isAvatarUploadContentType(declaredType) ? declaredType : null;
  }

  const extension = file.name.split(".").pop()?.trim().toLowerCase() ?? "";
  return AVATAR_CONTENT_TYPE_BY_EXTENSION[extension] ?? null;
}

async function uploadToPresignedAvatarUrl(
  uploadUrl: string,
  file: File,
  contentType: AvatarUploadContentType,
): Promise<void> {
  if (typeof XMLHttpRequest === "undefined") {
    throw new Error("Avatar uploads are only available in a browser.");
  }

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.withCredentials = false;
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(
          new Error(
            `Storage upload failed with status ${xhr.status || "unknown"}.`,
          ),
        );
      }
    });
    xhr.addEventListener("error", () =>
      reject(
        new Error("Storage upload failed before a response was received."),
      ),
    );
    xhr.addEventListener("abort", () =>
      reject(new Error("Storage upload was cancelled.")),
    );
    xhr.send(file);
  });
}

async function generatedAvatarFile(previewUrl: string): Promise<File> {
  const url = new URL(previewUrl);
  const baseUrl = new URL(DICEBEAR_BASE_URL);
  if (
    url.origin !== baseUrl.origin ||
    !url.pathname.startsWith(`${baseUrl.pathname}/`) ||
    !url.pathname.endsWith("/svg") ||
    !url.searchParams.has("seed")
  ) {
    throw new Error("Generated avatar URL is invalid.");
  }

  url.pathname = `${url.pathname.slice(0, -4)}/png`;
  const response = await fetch(url.href, { credentials: "omit" });
  if (!response.ok) {
    throw new Error("Generated avatar could not be downloaded.");
  }

  const blob = await response.blob();
  return new File([blob], "generated-avatar.png", { type: "image/png" });
}

const GOOGLE_ONE_TAP_NONCE_STORAGE_KEY = "veolms:google_one_tap_nonce";
const NONCE_REUSE_SAFETY_MARGIN_MS = 5 * 60 * 1000; // 5 minutes

let inFlightNoncePromise: Promise<GoogleOneTapNonceResponse> | null = null;

function readCachedNonce(): GoogleOneTapNonceResponse | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(GOOGLE_ONE_TAP_NONCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GoogleOneTapNonceResponse;
    if (
      typeof parsed?.nonce === "string" &&
      typeof parsed?.expiresAt === "string"
    ) {
      const expiresAtMs = Date.parse(parsed.expiresAt);
      if (
        !Number.isNaN(expiresAtMs) &&
        expiresAtMs - Date.now() > NONCE_REUSE_SAFETY_MARGIN_MS
      ) {
        return parsed;
      }
    }
    window.sessionStorage.removeItem(GOOGLE_ONE_TAP_NONCE_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

function writeCachedNonce(data: GoogleOneTapNonceResponse): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      GOOGLE_ONE_TAP_NONCE_STORAGE_KEY,
      JSON.stringify(data),
    );
  } catch {
    // Storage can be unavailable in privacy-restricted contexts.
  }
}

export function clearGoogleOneTapNonce(): void {
  inFlightNoncePromise = null;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(GOOGLE_ONE_TAP_NONCE_STORAGE_KEY);
  } catch {
    // Storage can be unavailable in privacy-restricted contexts.
  }
}

/**
 * Sign-in requests go without a CORS preflight (see `simple` in api-client):
 * a student who cannot sign in cannot use anything else either.
 */
const SIGN_IN = { simple: true } as const;

export const authService = {
  sendOtp: (payload: OtpSendRequest): Promise<OtpSendResponse> => {
    return api.post<OtpSendResponse>("/auth/otp/send", payload, SIGN_IN);
  },

  sendPhoneVerificationOtp: (
    payload: PhoneVerificationSendRequest,
  ): Promise<OtpSendResponse> => {
    return api.post<OtpSendResponse>("/auth/me/phone/otp/send", payload);
  },

  sendEmailVerificationOtp: (
    payload: EmailVerificationSendRequest,
  ): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>("/auth/me/email/otp/send", payload);
  },

  sendActiveSessionsVerificationCode: async (
    payload?: SendActiveSessionsVerificationRequest,
  ): Promise<SendActiveSessionsVerificationResponse> => {
    const [response, { sendActiveSessionsVerificationResponseSchema }] =
      await Promise.all([
        api.post<unknown>("/auth/sessions/verification/send", payload),
        import("@veolms/contracts/auth/session"),
      ]);
    return sendActiveSessionsVerificationResponseSchema.parse(response);
  },

  verifyActiveSessionsCode: async (
    payload: ActiveSessionsVerificationRequest,
  ): Promise<ActiveSessionsVerificationResponse> => {
    const [response, { activeSessionsVerificationResponseSchema }] =
      await Promise.all([
        api.post<unknown>("/auth/sessions/verification/verify", payload),
        import("@veolms/contracts/auth/session"),
      ]);
    return activeSessionsVerificationResponseSchema.parse(response);
  },

  verifyPhoneNumber: (
    payload: PhoneVerificationVerifyRequest,
  ): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>("/auth/me/phone/otp/verify", payload);
  },

  verifyEmail: (
    payload: EmailVerificationVerifyRequest,
  ): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>("/auth/me/email/otp/verify", payload);
  },

  login: (payload: LoginRequest): Promise<LoginResponse> => {
    return api.post<LoginResponse>("/auth/login", payload, SIGN_IN);
  },

  register: (payload: RegisterRequest): Promise<LoginResponse> => {
    return api.post<LoginResponse>("/auth/register", payload, SIGN_IN);
  },

  /** Signs in someone handed over from another site (an academy's launch). */
  signInWithHandoff: (token: string): Promise<LoginResponse> => {
    return api.post<LoginResponse>("/auth/handoff", { token }, SIGN_IN);
  },

  getOauthUrl: (payload: OauthUrlRequest): Promise<OauthUrlResponse> => {
    return api.post<OauthUrlResponse>("/auth/oauth/url", payload, SIGN_IN);
  },

  /**
   * Signs in with the provider's code. A Google account that matched an
   * account whose email was never proven answers 202 with a challenge
   * instead (see `isOauthLinkChallenge`): nobody is signed in yet.
   */
  oauthLogin: (
    payload: OauthLoginRequest,
  ): Promise<LoginResponse | OauthLinkChallengeResponse> => {
    return api.post<LoginResponse | OauthLinkChallengeResponse>(
      "/auth/oauth/login",
      payload,
      SIGN_IN,
    );
  },

  /** Confirms a held Google link with the code emailed for it; signs in. */
  confirmOauthLink: (
    payload: OauthLinkConfirmRequest,
  ): Promise<LoginResponse> => {
    return api.post<LoginResponse>(
      "/auth/oauth/link/confirm",
      payload,
      SIGN_IN,
    );
  },

  getAuthConfig: (): Promise<AuthConfigResponse> => {
    return api.get<AuthConfigResponse>("/auth/config");
  },

  reportSignInFailures: (
    payload: SignInFailureReportRequest,
  ): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>(
      "/auth/sign-in-failures",
      payload,
      SIGN_IN,
    );
  },

  /** Like `oauthLogin`, a held link answers with a challenge (202). */
  googleOneTapLogin: (
    payload: GoogleOneTapLoginRequest,
  ): Promise<LoginResponse | OauthLinkChallengeResponse> => {
    clearGoogleOneTapNonce();
    // The client has no global timeout; without one a hung request leaves the
    // One Tap UI stuck on "Verifying…" with the login buttons locked.
    return api.post<LoginResponse | OauthLinkChallengeResponse>(
      "/auth/oauth/google/one-tap",
      payload,
      {
        ...SIGN_IN,
        timeout: 20_000,
      },
    );
  },
  getGoogleOneTapNonce: (): Promise<GoogleOneTapNonceResponse> => {
    const cached = readCachedNonce();
    if (cached) {
      return Promise.resolve(cached);
    }
    if (inFlightNoncePromise) {
      return inFlightNoncePromise;
    }
    const fetchPromise = api
      .post<GoogleOneTapNonceResponse>("/auth/oauth/google/nonce", undefined, {
        ...SIGN_IN,
        timeout: 20_000,
      })
      .then((data) => {
        writeCachedNonce(data);
        return data;
      })
      .finally(() => {
        if (inFlightNoncePromise === fetchPromise) {
          inFlightNoncePromise = null;
        }
      });
    inFlightNoncePromise = fetchPromise;
    return fetchPromise;
  },
  clearGoogleOneTapNonce: (): void => {
    clearGoogleOneTapNonce();
  },

  setupTotp: (): Promise<TotpSetupResponse> => {
    return api.post<TotpSetupResponse>("/auth/totp/setup");
  },

  enableTotp: (
    payload: TotpEnableRequest,
  ): Promise<{ backupCodes: string[] }> => {
    return api.post<{ backupCodes: string[] }>("/auth/totp/enable", payload);
  },

  disableTotp: (): Promise<AuthMessageResponse> => {
    return api.delete<AuthMessageResponse>("/auth/totp");
  },

  getConnectedAccounts: (): Promise<ConnectedAccountsResponse> => {
    return api.get<ConnectedAccountsResponse>("/me/connected-accounts");
  },

  /** Unlinks Google; answers 204, also when none was linked. */
  removeConnectedGoogleAccount: async (): Promise<void> => {
    await api.delete<unknown>("/me/connected-accounts/google");
  },

  deletePasskeys: (): Promise<AuthMessageResponse> => {
    return api.delete<AuthMessageResponse>("/auth/passkey");
  },

  verifyMfaTotp: (payload: TotpVerifyRequest): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>("/auth/totp/verify", payload, SIGN_IN);
  },

  getPasskeyRegisterOptions:
    async (): Promise<PasskeyRegistrationOptionsResponse> => {
      const [response, { passkeyRegistrationOptionsResponseSchema }] =
        await Promise.all([
          api.post<unknown>("/auth/passkey/register/options"),
          import("@veolms/contracts/auth/session"),
        ]);
      return passkeyRegistrationOptionsResponseSchema.parse(response);
    },

  verifyPasskeyRegister: (payload: {
    response: unknown;
  }): Promise<PasskeyRegisterVerifyResponse> => {
    return api.post<PasskeyRegisterVerifyResponse>(
      "/auth/passkey/register/verify",
      payload,
    );
  },

  regenerateBackupCodes: (): Promise<BackupCodesResponse> => {
    return api.post<BackupCodesResponse>("/auth/backup-codes");
  },

  getPasskeyLoginOptions:
    async (): Promise<PasskeyAuthenticationOptionsResponse> => {
      const [response, { passkeyAuthenticationOptionsResponseSchema }] =
        await Promise.all([
          api.post<unknown>("/auth/passkey/login/options", {}, SIGN_IN),
          import("@veolms/contracts/auth/session"),
        ]);
      return passkeyAuthenticationOptionsResponseSchema.parse(response);
    },

  verifyPasskeyLogin: (payload: {
    response: unknown;
  }): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>(
      "/auth/passkey/login/verify",
      payload,
      SIGN_IN,
    );
  },

  getSessions: async (): Promise<SessionResponse[]> => {
    const [response, { sessionResponseSchema }] = await Promise.all([
      api.get<unknown>("/auth/sessions"),
      import("@veolms/contracts/auth/session"),
    ]);
    return sessionResponseSchema.array().parse(response);
  },

  revokeSession: (id: string): Promise<AuthMessageResponse> => {
    return api.delete<AuthMessageResponse>(`/auth/sessions/${id}`);
  },

  revokeAllOtherSessions: (): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>("/auth/sessions/revoke-all");
  },

  getMe: async (): Promise<CurrentUserResponse> => {
    const response = await api.get<CurrentUserResponse>("/auth/me");
    return response;
  },

  /** Which of these names (up to 25) are members' usernames. */
  listExistingUsernames: async (
    names: readonly string[],
  ): Promise<string[]> => {
    const response = await api.get<{ usernames: string[] }>(
      `/auth/usernames/existing?names=${encodeURIComponent(names.join(","))}`,
    );
    return response.usernames;
  },

  getPublicProfile: async (
    username: string,
  ): Promise<PublicProfileResponse> => {
    const [response, { publicProfileResponseSchema }] = await Promise.all([
      api.get<unknown>(`/auth/profiles/${encodeURIComponent(username)}`),
      import("@veolms/contracts/auth/user"),
    ]);
    return publicProfileResponseSchema.parse(response);
  },

  updateProfile: (
    payload: ProfileUpdateRequest,
  ): Promise<UserProfileResponse> => {
    return api.patch<UserProfileResponse>("/auth/me", payload);
  },

  uploadAvatarPhoto: (file: File): Promise<UserProfileResponse> => {
    const contentType = resolveAvatarUploadContentType(file);
    if (!contentType) {
      return Promise.reject(
        new Error("Choose a JPEG, PNG, WebP, or GIF image."),
      );
    }

    const payload: AvatarUploadPresignRequest = {
      contentType,
      fileSize: file.size,
    };

    return api
      .post<AvatarUploadPresignResponse>("/auth/me/avatar/presign", payload)
      .then(({ uploadId, uploadUrl }) =>
        uploadToPresignedAvatarUrl(uploadUrl, file, contentType).then(
          () => uploadId,
        ),
      )
      .then((uploadId) =>
        api.post<UserProfileResponse>("/auth/me/avatar/complete", {
          ...payload,
          uploadId,
        }),
      );
  },

  /** Uses the same presigned browser-to-R2 flow as course media uploads. */
  uploadGeneratedAvatar: async (
    previewUrl: string,
  ): Promise<UserProfileResponse> => {
    const file = await generatedAvatarFile(previewUrl);
    return authService.uploadAvatarPhoto(file);
  },

  getAvatars: (): Promise<UserAvatarListResponse> => {
    return api.get<UserAvatarListResponse>("/auth/me/avatars");
  },

  selectAvatar: (avatarId: string): Promise<UserProfileResponse> => {
    return api.post<UserProfileResponse>("/auth/me/avatar/select", {
      avatarId,
    });
  },

  logout: (): Promise<AuthMessageResponse> => {
    return api.post<AuthMessageResponse>("/auth/logout");
  },
};
