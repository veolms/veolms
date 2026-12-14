/**
 * How the site signs people in with Google: which Google client it uses,
 * and where Google sends a visitor back to.
 *
 * Read them through `googleSignIn(config)`. By default they are the
 * configured client (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET), Google sends
 * the visitor straight back to the page that asked, and Google's own
 * prompts (One Tap, the silent check) run on the site's pages.
 *
 * A deployment that serves the same code under many addresses cannot
 * register each of them with Google, which takes no patterns. It sets a
 * provider with `setGoogleSignInProvider`, read at the moment sign-in is
 * set up or finished (for example from an AsyncLocalStorage set per
 * request), that names a relay: one address Google knows, which passes
 * Google's answer on to the page that asked. What the provider leaves out
 * keeps its default; an empty client id turns Google sign-in off.
 */

export interface GoogleSignInRelay {
  /** The relay's address, sent to Google as the return address. */
  redirectUri: string;
  /**
   * The `state` sent to Google: the sign-in's own state and the page to
   * return to, sealed so that only the relay can open it, and the relay
   * hands the page back the state it was given.
   */
  sealState(state: string, returnUri: string): string;
  /**
   * The PKCE secret of a sign-in, made on the server from its state rather
   * than kept in the visitor's cookie. A relay serves many sites with one
   * client: a secret the visitor can read would let a code that reached one
   * site be spent on another. Made from the state and the site, the code
   * Google issues is good only where the sign-in began. Left out, the
   * secret is random and kept in the cookie.
   */
  codeVerifier?(state: string): string;
  /**
   * A new state for a sign-in begun on the site running now, and whether a
   * state that came back was made for this site. With both, a sign-in's
   * answer is accepted only where the sign-in began, whatever cookie the
   * caller presents. Left out, the state is random and any is accepted
   * that matches the cookie.
   */
  newState?(): string;
  ownsState?(state: string): boolean;
}

/** Why Google sign-in cannot be used on a site right now. */
export type GoogleUnavailableReason =
  | "disabled_by_platform"
  | "disabled_by_academy"
  | "not_configured"
  | "relay_not_configured";

export interface GoogleSignInSettings {
  clientId: string;
  clientSecret: string;
  /** Google sends visitors to this relay instead of the asking page. */
  relay: GoogleSignInRelay | null;
  /**
   * Origins a sign-in may return to, besides those the API accepts
   * requests from (CORS): the site's own, when it is served under its
   * visitors' addresses.
   */
  returnOrigins: readonly string[];
  /**
   * Whether the site's pages may ask Google directly (One Tap, the silent
   * check before the sign-in window). Google answers them only on
   * addresses registered for the client.
   */
  promptsOnPage: boolean;
  /**
   * Set by the site's provider when the site needs a relay it does not
   * have; Google sign-in is then unavailable there.
   */
  unavailableReason: "relay_not_configured" | null;
}

/** The configured values Google sign-in defaults to. */
export interface GoogleSignInSource {
  GOOGLE_CLIENT_ID?: string | undefined;
  GOOGLE_CLIENT_SECRET?: string | undefined;
}

export type GoogleSignInOverride = Partial<GoogleSignInSettings>;

let provider: (() => GoogleSignInOverride | undefined) | null = null;

/** Sets (or with null removes) the provider of per-use Google sign-in. */
export function setGoogleSignInProvider(
  next: (() => GoogleSignInOverride | undefined) | null,
): void {
  provider = next;
}

/** Google sign-in as it applies right now. */
export function googleSignIn(config: GoogleSignInSource): GoogleSignInSettings {
  const override = provider?.() ?? {};
  return {
    clientId: override.clientId ?? config.GOOGLE_CLIENT_ID ?? "",
    clientSecret: override.clientSecret ?? config.GOOGLE_CLIENT_SECRET ?? "",
    relay: override.relay ?? null,
    returnOrigins: override.returnOrigins ?? [],
    promptsOnPage: override.promptsOnPage ?? true,
    unavailableReason: override.unavailableReason ?? null,
  };
}
