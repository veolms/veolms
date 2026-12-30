/**
 * A signal that stops when the person stops, or after `ms`, whichever
 * comes first. The summary is a step before the work the person asked
 * for: a slow model must not keep them waiting for it.
 */
export function withTimeLimit(
  signal: AbortSignal | undefined,
  ms: number,
): AbortSignal {
  const limit = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, limit]) : limit;
}
