/** The part of VS Code's Memento the site list needs. */
export interface Memento {
  get<T>(key: string, fallback: T): T;
  update(key: string, value: unknown): PromiseLike<void>;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** A site's origin from whatever the learner typed. Throws a plain message when it cannot be used. */
export function normaliseSite(input: string): string {
  const text = input.trim();
  if (!text) throw new Error("Type the address of your site.");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text)
    ? text
    : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`"${text}" is not a site address.`);
  }
  if (!url.hostname) throw new Error(`"${text}" is not a site address.`);
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("Use an https:// address. Only localhost may use http://.");
  }
  return url.origin;
}

const SITES_KEY = "veolms.sites";
const ACTIVE_KEY = "veolms.activeSite";
const APIS_KEY = "veolms.siteApis";

/** The sites the learner added, and the one the tree shows (globalState). */
export class SiteList {
  private readonly state: Memento;
  private readonly fixedSite: string | null;
  /** Called when another site becomes the active one. */
  onSwitch?: () => void;

  constructor(state: Memento, fixedSite: string | null = null) {
    this.state = state;
    this.fixedSite = fixedSite;
  }

  /** A fixed-site build opens that one site only. */
  private checkFixed(origin: string): boolean {
    if (!this.fixedSite) return false;
    if (origin !== this.fixedSite)
      throw new Error(
        `This extension opens ${new URL(this.fixedSite).host} only.`,
      );
    return true;
  }

  list(): string[] {
    if (this.fixedSite) return [this.fixedSite];
    return this.state.get<string[]>(SITES_KEY, []);
  }

  active(): string | undefined {
    const site = this.state.get<string | undefined>(ACTIVE_KEY, undefined);
    if (this.fixedSite) return this.fixedSite;
    return site && this.list().includes(site) ? site : this.list()[0];
  }

  async add(origin: string): Promise<void> {
    if (this.checkFixed(origin)) return;
    if (this.list().includes(origin)) return;
    await this.state.update(SITES_KEY, [...this.list(), origin]);
  }

  /** Where the site's API is (its `/editor/site.json`), once found. */
  apiBase(origin: string): string | undefined {
    return this.state.get<Record<string, string>>(APIS_KEY, {})[origin];
  }

  async setApiBase(origin: string, apiBase: string): Promise<void> {
    await this.state.update(APIS_KEY, {
      ...this.state.get<Record<string, string>>(APIS_KEY, {}),
      [origin]: apiBase,
    });
  }

  async setActive(origin: string): Promise<void> {
    if (this.checkFixed(origin)) return;
    if (!this.list().includes(origin))
      throw new Error(`${origin} is not one of your sites.`);
    const was = this.active();
    await this.state.update(ACTIVE_KEY, origin);
    if (origin !== was) this.onSwitch?.();
  }
}
