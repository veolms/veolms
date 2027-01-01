/*
 * Words and rules for the web addresses an author types into the notes
 * (links, bookmarks, embeds), shared by the tool bar and the settings panel.
 */

/** The sites an embed can come from, as the author reads them. */
export const EMBED_HOSTS_IN_WORDS =
  "YouTube, Vimeo, Loom, CodePen, CodeSandbox, StackBlitz, GitHub Gist or Figma";

/** Why an embed address was refused. */
export const EMBED_ADDRESS_PROBLEM = `Embeds can come from ${EMBED_HOSTS_IN_WORDS}, as an https address.`;

/** Why a link or bookmark address was refused. */
export const LINK_ADDRESS_PROBLEM =
  "Use a web address (https://…) or an email (mailto:…).";

/** The address as typed, with https:// in front when it names no scheme. */
export function withScheme(address: string): string {
  return /^[a-z][a-z0-9+.-]*:/i.test(address) ? address : `https://${address}`;
}
