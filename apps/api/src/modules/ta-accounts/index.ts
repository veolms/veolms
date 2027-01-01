/**
 * TA (teacher assistant) accounts: what other modules may use. The admin
 * routes (ta-accounts.routes.ts) load on their own; nothing here imports
 * auth or team, so auth can depend on it without a loop.
 */
export {
  createTaSignInService,
  taCannotSignIn,
  taUsesChatCode,
  type TaSignInService,
  type TaSignInTarget,
} from "./ta-sign-in.service.ts";
export { createStaffAudit, type StaffAudit } from "./staff-audit.ts";
export { insertAuditEvent, isTaAccount } from "./ta-accounts.repository.ts";
