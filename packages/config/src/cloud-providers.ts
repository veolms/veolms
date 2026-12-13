/**
 * Local runtime extension points registered by the cloud console plugin.
 * The super-admin branch currently targets a newer core submodule revision;
 * keeping these registries here lets its console routes boot in this checkout
 * until that revision is available.
 */
type RuntimeProvider = (...args: any[]) => unknown;

let usageLimitsProvider: RuntimeProvider | null = null;
let featureSwitchProvider: RuntimeProvider | null = null;
let siteNoticesProvider: RuntimeProvider | null = null;
let personBlockProvider: RuntimeProvider | null = null;

export function setUsageLimitsProvider(next: RuntimeProvider | null): void {
  usageLimitsProvider = next;
}

export function getUsageLimitsProvider(): RuntimeProvider | null {
  return usageLimitsProvider;
}

export function setFeatureSwitchProvider(next: RuntimeProvider | null): void {
  featureSwitchProvider = next;
}

export function getFeatureSwitchProvider(): RuntimeProvider | null {
  return featureSwitchProvider;
}

export function setSiteNoticesProvider(next: RuntimeProvider | null): void {
  siteNoticesProvider = next;
}

export function getSiteNoticesProvider(): RuntimeProvider | null {
  return siteNoticesProvider;
}

export function setPersonBlockProvider(next: RuntimeProvider | null): void {
  personBlockProvider = next;
}

export function getPersonBlockProvider(): RuntimeProvider | null {
  return personBlockProvider;
}
