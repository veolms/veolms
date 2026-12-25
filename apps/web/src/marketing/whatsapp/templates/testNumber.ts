/**
 * The number a test is offered to: the last one a test reached from this
 * account on this device, else the account's own verified one. Kept on the
 * device only, under the account's id, so it stays through signing out and
 * is never offered to another account.
 */
import { accountScopedStorageKey } from "../../../store/accountScopedStorage.ts";

type TestNumberStorage = Pick<Storage, "getItem" | "setItem">;

const KEY = "veolms:whatsapp-test-number";

/** Reading `localStorage` itself throws where storage is blocked. */
function deviceStorage(): TestNumberStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function rememberTestNumber(
  userId: string,
  phoneNo: string,
  storage = deviceStorage(),
): void {
  try {
    storage?.setItem(accountScopedStorageKey(userId, KEY), phoneNo);
  } catch {
    // Full or blocked: it is asked for again next time.
  }
}

export function defaultTestNumber(
  user:
    | {
        id: string;
        phoneNo?: string | null | undefined;
        mobileVerified?: boolean | undefined;
      }
    | null
    | undefined,
  storage = deviceStorage(),
): string | null {
  if (!user) return null;
  try {
    const last = storage?.getItem(accountScopedStorageKey(user.id, KEY));
    if (last && /^\+[1-9]\d{7,14}$/u.test(last)) return last;
  } catch {
    // Blocked storage leaves the account's own number.
  }
  return (user.mobileVerified && user.phoneNo) || null;
}
