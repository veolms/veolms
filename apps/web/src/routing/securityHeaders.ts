/**
 * The browser protections every page of the website is served with.
 *
 * The website is static files plus a Cloudflare Worker for the addresses
 * that have no file of their own. Cloudflare applies the `_headers` file to
 * both (the Worker gets the app shell through the ASSETS binding, which
 * applies it too), so the build appends one `/*` block made here to
 * `build/client/_headers` (`securityHeadersPlugin` in vite.config.ts).
 *
 * Two Content Security Policies are sent:
 *
 * - Enforced: only rules that cannot break a page. Who may frame the site
 *   (clickjacking), no plugins (<object>/<embed>), and no <base> pointing
 *   elsewhere.
 * - Report-Only: the full list of where scripts, styles, connections,
 *   frames, media and so on may come from. Browsers only report what it
 *   would block (to the API, `report-uri`), so it can be checked against
 *   real traffic before anyone enforces it.
 *
 * Pages need inline scripts (React Router writes each page's data into the
 * page, and prerendered pages cannot carry a per-request nonce), and the
 * coding-practice sandbox runs learner code with `new Function` in srcdoc
 * frames, which inherit this page's policy. So script-src keeps
 * 'unsafe-inline' and 'unsafe-eval'; the policy limits where code is
 * loaded from, not inline code.
 */

export interface SecurityHeadersInput {
  /** The browser-facing API address (VITE_API_BASE_URL), maybe relative. */
  apiBaseUrl: string;
  /** Where course media and images come from (VITE_CDN_URL and others). */
  mediaUrls?: Array<string | undefined>;
  /** The site's public origin (VITE_SITE_URL), when known. */
  siteOrigin?: string | null;
  /**
   * More sources for connect/img/media/frame, space separated
   * (CSP_EXTRA_SOURCES), e.g. an image host the API hands out.
   */
  extraSources?: string;
}

/** Google sign-in: the button and One Tap script, its frames and styles. */
const GOOGLE_SIGN_IN = "https://accounts.google.com";
/** Razorpay Checkout: its script, the payment frame and its calls. */
const RAZORPAY = ["https://checkout.razorpay.com", "https://api.razorpay.com"];
/** Presigned uploads and downloads (Cloudflare R2's S3 address). */
const OBJECT_STORAGE = "https://*.r2.cloudflarestorage.com";

/** The origin of an absolute http(s) address; null for relative ones. */
export function originOf(address: string | undefined | null): string | null {
  if (!address) return null;
  try {
    const url = new URL(address);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => !!value))];
}

/** Where browsers send CSP reports: the API's collector. */
export function cspReportUrl(apiBaseUrl: string): string {
  return `${apiBaseUrl.replace(/\/+$/u, "")}/security/csp-reports`;
}

function directives(entries: Array<[string, string[]]>): string {
  return entries
    .map(([name, sources]) =>
      sources.length > 0 ? `${name} ${sources.join(" ")}` : name,
    )
    .join("; ");
}

/** Enforced: what can be blocked without breaking any page. */
export function enforcedContentSecurityPolicy(): string {
  return directives([
    // Only the site itself may frame its pages: Google's silent sign-in
    // check loads our own callback page in a frame of our own page.
    ["frame-ancestors", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
  ]);
}

/** Report-Only: the full policy, to be enforced once reports are clean. */
export function reportOnlyContentSecurityPolicy(
  input: SecurityHeadersInput,
): string {
  const api = originOf(input.apiBaseUrl);
  const media = unique((input.mediaUrls ?? []).map(originOf));
  const extra = (input.extraSources ?? "").split(/\s+/u).filter(Boolean);
  const firstParty = unique([api, ...media, ...extra]);

  return directives([
    ["default-src", ["'self'"]],
    [
      "script-src",
      [
        "'self'",
        "'unsafe-inline'",
        "'unsafe-eval'",
        "'wasm-unsafe-eval'",
        `${GOOGLE_SIGN_IN}/gsi/client`,
        "https://checkout.razorpay.com",
      ],
    ],
    [
      "style-src",
      [
        "'self'",
        "'unsafe-inline'",
        `${GOOGLE_SIGN_IN}/gsi/style`,
        "https://fonts.googleapis.com",
      ],
    ],
    ["font-src", ["'self'", "data:", "https://fonts.gstatic.com"]],
    // Avatars and pictures come from many hosts (Google profile pictures,
    // flags, link previews); an image cannot run code.
    ["img-src", ["'self'", "data:", "blob:", "https:"]],
    ["media-src", ["'self'", "data:", "blob:", ...firstParty, OBJECT_STORAGE]],
    [
      "connect-src",
      unique([
        "'self'",
        "data:",
        "blob:",
        ...firstParty,
        OBJECT_STORAGE,
        GOOGLE_SIGN_IN,
        ...RAZORPAY,
        "https://lumberjack.razorpay.com",
      ]),
    ],
    [
      "frame-src",
      unique([
        "'self'",
        "blob:",
        "data:",
        ...firstParty,
        OBJECT_STORAGE,
        GOOGLE_SIGN_IN,
        ...RAZORPAY,
        "https://www.youtube.com",
        "https://www.youtube-nocookie.com",
      ]),
    ],
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["form-action", unique(["'self'", api, ...RAZORPAY])],
    ["frame-ancestors", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["report-uri", [cspReportUrl(input.apiBaseUrl)]],
  ]);
}

/** Every header, in the order they are written. */
export function securityHeaders(
  input: SecurityHeadersInput,
): Array<[string, string]> {
  const https = !input.siteOrigin || input.siteOrigin.startsWith("https:");
  return [
    // One year. Without includeSubDomains: other names under the site's
    // domain (mail, older sites) are not ours to vouch for.
    ...(https
      ? ([["Strict-Transport-Security", "max-age=31536000"]] as Array<
          [string, string]
        >)
      : []),
    ["X-Content-Type-Options", "nosniff"],
    ["X-Frame-Options", "SAMEORIGIN"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
    [
      "Permissions-Policy",
      [
        // Voice messages and photos in chat.
        "camera=(self)",
        "microphone=(self)",
        'payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com")',
        "geolocation=()",
        "usb=()",
        "serial=()",
        "hid=()",
        "bluetooth=()",
        "midi=()",
        "magnetometer=()",
        "gyroscope=()",
        "accelerometer=()",
        "browsing-topics=()",
      ].join(", "),
    ],
    // Pages opened from here (Google's and Razorpay's windows) can still
    // answer the page that opened them; other sites' windows cannot reach in.
    ["Cross-Origin-Opener-Policy", "same-origin-allow-popups"],
    // Ask for the site's own process (no document.domain games).
    ["Origin-Agent-Cluster", "?1"],
    ["X-Permitted-Cross-Domain-Policies", "none"],
    ["Content-Security-Policy", enforcedContentSecurityPolicy()],
    [
      "Content-Security-Policy-Report-Only",
      reportOnlyContentSecurityPolicy(input),
    ],
  ];
}

const SELF_ONLY_FRAMING = "frame-ancestors 'self'";
const NO_FRAMING = "frame-ancestors 'none'";
const SELF_AND_EDITOR_FRAMING = "frame-ancestors 'self' vscode-webview:";

/** Whether an address is a page shown inside the VS Code extension's panel. */
export function isEditorEmbed(address: string | URL): boolean {
  try {
    return new URL(address).searchParams.get("embed") === "editor";
  } catch {
    return false;
  }
}

/**
 * Lets the VS Code panel (a `vscode-webview:` page) frame a response. Only
 * for addresses with `?embed=editor`: the `_headers` file cannot tell them
 * apart (it matches paths, not queries), so the Worker applies this to the
 * pages it answers. X-Frame-Options has no form that allows the panel, so
 * it is dropped; the CSP's frame-ancestors still keeps everyone else out.
 */
export function allowEditorFraming(headers: Headers): void {
  headers.delete("X-Frame-Options");
  for (const name of [
    "Content-Security-Policy",
    "Content-Security-Policy-Report-Only",
  ]) {
    const policy = headers.get(name);
    if (policy) {
      headers.set(
        name,
        policy.replaceAll(SELF_ONLY_FRAMING, SELF_AND_EDITOR_FRAMING),
      );
    }
  }
}

/** The page that lets an AI app in; `%63onnect` and `/connect/` open it too. */
export function isConsentPage(address: string | URL): boolean {
  try {
    return /^\/+connect\/*$/u.test(
      decodeURIComponent(new URL(address).pathname),
    );
  } catch {
    return false;
  }
}

/**
 * Keeps a page out of every frame, our own and the VS Code panel's
 * included, so nobody can lay something over its Allow button.
 */
export function forbidFraming(headers: Headers): void {
  headers.set("X-Frame-Options", "DENY");
  const name = "Content-Security-Policy";
  const policy = headers.get(name);
  headers.set(
    name,
    policy?.includes(SELF_ONLY_FRAMING)
      ? policy.replaceAll(SELF_ONLY_FRAMING, NO_FRAMING)
      : [policy, NO_FRAMING].filter(Boolean).join(", "),
  );
}

/** The `/*` block for Cloudflare's `_headers` file. */
export function headersFileBlock(input: SecurityHeadersInput): string {
  const lines = securityHeaders(input).map(
    ([name, value]) => `  ${name}: ${value}`,
  );
  return [
    "# Security headers for every page (src/routing/securityHeaders.ts).",
    "/*",
    ...lines,
    "",
  ].join("\n");
}
