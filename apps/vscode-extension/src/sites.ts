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

  constructor(state: Memento) {
    this.state = state;
  }

  list(): string[] {
    return this.state.get<string[]>(SITES_KEY, []);
  }

  active(): string | undefined {
    const site = this.state.get<string | undefined>(ACTIVE_KEY, undefined);
    return site && this.list().includes(site) ? site : this.list()[0];
  }

  async add(origin: string): Promise<void> {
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
    if (!this.list().includes(origin))
      throw new Error(`${origin} is not one of your sites.`);
    await this.state.update(ACTIVE_KEY, origin);
  }
}
