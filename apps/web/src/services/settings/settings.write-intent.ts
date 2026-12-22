/**
 * Orders settings.json writes across the features that can replace the whole
 * document. A palette sync reads the file and rewrites its theme method, so a
 * later palette choice or editor Apply makes an earlier palette intent stale.
 * A stale palette sync must cancel instead of fetching a fresh revision and
 * writing over the newer document.
 */
let writeIntent = 0;

export function claimSettingsWriteIntent(): number {
  return (writeIntent += 1);
}

export function isSettingsWriteIntentCurrent(intent: number): boolean {
  return intent === writeIntent;
}
