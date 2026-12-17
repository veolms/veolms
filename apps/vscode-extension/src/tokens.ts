/** The part of VS Code's SecretStorage the extension needs. */
export interface SecretStore {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

export interface StoredToken {
  token: string;
  tokenId: string;
  userName: string;
}

const keyFor = (origin: string) => `veolms.token:${origin}`;

/** One editor token per site, kept only in SecretStorage. Never log or show these values. */
export function createTokenStore(secrets: SecretStore) {
  const dropping = new Set<string>();

  async function get(origin: string): Promise<StoredToken | undefined> {
    const raw = await secrets.get(keyFor(origin));
    if (!raw) return undefined;
    try {
      const v = JSON.parse(raw) as Partial<StoredToken>;
      if (
        typeof v.token === "string" &&
        typeof v.tokenId === "string" &&
        typeof v.userName === "string"
      ) {
        return { token: v.token, tokenId: v.tokenId, userName: v.userName };
      }
    } catch {
      // A damaged entry is the same as none.
    }
    return undefined;
  }

  return {
    get,
    async set(origin: string, value: StoredToken): Promise<void> {
      await secrets.store(keyFor(origin), JSON.stringify(value));
    },
    async delete(origin: string): Promise<void> {
      await secrets.delete(keyFor(origin));
    },
    /** Forget the token only if it is still this one; true when this call removed it. */
    async dropIfSame(origin: string, token: string): Promise<boolean> {
      // Claimed before the first await, so two refused calls cannot both win.
      const claim = `${origin} ${token}`;
      if (dropping.has(claim)) return false;
      dropping.add(claim);
      try {
        if ((await get(origin))?.token !== token) return false;
        await secrets.delete(keyFor(origin));
        return true;
      } finally {
        dropping.delete(claim);
      }
    },
  };
}

export type TokenStore = ReturnType<typeof createTokenStore>;
