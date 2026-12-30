/**
 * Public Auth module surface. Repositories and feature internals stay private;
 * other modules may depend on service contracts exposed here.
 */
export {
  createAuthService,
  type AuthService,
  type AuthServiceOptions,
} from "./authentication/authentication.service.ts";
export {
  endAiConnections,
  takeConnectionTurn,
} from "./ai-connections/connection-turns.ts";
export { endEverySignIn, lockAccount } from "./shared/account-lock.ts";
export {
  createSessionService,
  type SessionService,
  type SessionServiceOptions,
} from "./session/session.service.ts";
export {
  clearSessionAuthCache,
  evictCachedUserSessions,
} from "./shared/session-auth-cache.ts";
export { setSignInClaim, type SignInClaim } from "./shared/sign-in-claim.ts";
export {
  isLocalAnyCourseUnenroll,
  isTestLoginAccount,
} from "./shared/auth.utils.ts";
export {
  forgetAcademy,
  getAcademyId,
  getAcademyRow,
} from "./setup/academy-cache.ts";
export * from "./shared/auth.constants.ts";
export * from "./shared/auth.types.ts";
