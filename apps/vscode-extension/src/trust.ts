export interface TrustWorkspace {
  isTrusted: boolean;
  onDidGrantWorkspaceTrust(listener: () => void): { dispose(): void };
}

/** Runs `start` in a trusted folder. Until the folder is trusted, only `paused` runs. */
export function whenTrusted(
  ws: TrustWorkspace,
  paused: () => { dispose(): void },
  start: () => void,
): { dispose(): void } {
  if (ws.isTrusted) {
    start();
    return { dispose: () => {} };
  }
  const held = paused();
  const waiting = ws.onDidGrantWorkspaceTrust(() => {
    waiting.dispose();
    held.dispose();
    start();
  });
  return {
    dispose: () => {
      waiting.dispose();
      held.dispose();
    },
  };
}
