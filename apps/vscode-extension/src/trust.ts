export interface TrustWorkspace {
  isTrusted: boolean;
  onDidGrantWorkspaceTrust(listener: () => void): { dispose(): void };
}

/**
 * Runs `start` in a trusted folder. Until the folder is trusted, only `paused` runs.
 * `failed` hears a start that fails after trust was granted: activate() has returned by then.
 */
export function whenTrusted(
  ws: TrustWorkspace,
  paused: () => { dispose(): void },
  start: () => void | Promise<unknown>,
  failed?: (error: unknown) => void,
): { dispose(): void } {
  if (ws.isTrusted) {
    start();
    return { dispose: () => {} };
  }
  const held = paused();
  const waiting = ws.onDidGrantWorkspaceTrust(() => {
    waiting.dispose();
    held.dispose();
    void Promise.resolve(start()).catch(failed);
  });
  return {
    dispose: () => {
      waiting.dispose();
      held.dispose();
    },
  };
}
