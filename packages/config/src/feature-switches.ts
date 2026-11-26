/**
 * Feature switches per site (optional).
 *
 * Whether a feature is on is read from the `features` table. A deployment
 * that runs many sites from one database may set a provider with
 * `setFeatureSwitchProvider` that answers for the current site first: on,
 * off, or undefined to fall back to the table. The provider caches as it
 * needs; it is asked on every check.
 *
 * With no provider (a self-hosted install), the table alone decides.
 */

export type FeatureSwitchProvider = (
  featureKey: string,
) => Promise<boolean | undefined> | boolean | undefined;

let provider: FeatureSwitchProvider | null = null;

/** Sets (or with null removes) who answers feature switches first. */
export function setFeatureSwitchProvider(
  next: FeatureSwitchProvider | null,
): void {
  provider = next;
}

/** The site's own answer for a feature, or undefined to use the table. */
export async function siteFeatureSwitch(
  featureKey: string,
): Promise<boolean | undefined> {
  if (!provider) return undefined;
  return await provider(featureKey);
}
