/**
 * Asks for the landscape lock until it is granted. A phone may refuse it while
 * its screen settles from the last full screen, and a single refusal left the
 * next full screen upright. Returns whether the lock is held; a lock granted
 * after `stillWanted` turned false is released at once.
 */
export async function lockLandscapeWithRetry(
  lock: () => Promise<void>,
  unlock: () => void,
  stillWanted: () => boolean,
  { attempts = 6, delayMs = 150 } = {},
): Promise<boolean> {
  for (let attempt = 0; attempt < attempts && stillWanted(); attempt++) {
    try {
      await lock();
      if (stillWanted()) return true;
      unlock();
      return false;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return false;
}
