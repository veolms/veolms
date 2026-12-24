import type { ReactNode } from "react";

/*
 * WhatsApp's text formatting, drawn as React elements: *bold*, _italic_,
 * ~strikethrough~, ```monospace``` and web addresses. Nothing is ever set
 * as HTML. No lookbehind: older iPhones can't read it, so the character
 * before a mark is matched and put back.
 */
const TOKEN =
  /```([\s\S]+?)```|(https?:\/\/[^\s]+)|(^|[^\p{L}\p{N}])(?:\*([^\s*](?:[^*\n]*[^\s*])?)\*|_([^\s_](?:[^_\n]*[^\s_])?)_|~([^\s~](?:[^~\n]*[^\s~])?)~)(?![\p{L}\p{N}])/u;

export function formatWhatsAppText(value: string, depth = 0): ReactNode[] {
  const nodes: ReactNode[] = [];
  let rest = value;
  while (rest) {
    const match = depth > 3 ? null : TOKEN.exec(rest);
    if (!match) break;
    const [whole, mono, link, before, bold, italic, strike] = match;
    const lead = rest.slice(0, match.index) + (before ?? "");
    if (lead) nodes.push(lead);
    const key = nodes.length;
    if (mono !== undefined) {
      nodes.push(
        <code key={key} className="font-mono text-[0.92em]">
          {mono}
        </code>,
      );
    } else if (link !== undefined) {
      nodes.push(
        <span key={key} className="break-all text-(--wa-link)">
          {link}
        </span>,
      );
    } else if (bold !== undefined) {
      nodes.push(
        <strong key={key}>{formatWhatsAppText(bold, depth + 1)}</strong>,
      );
    } else if (italic !== undefined) {
      nodes.push(<em key={key}>{formatWhatsAppText(italic, depth + 1)}</em>);
    } else {
      nodes.push(<s key={key}>{formatWhatsAppText(strike!, depth + 1)}</s>);
    }
    rest = rest.slice(match.index + whole.length);
  }
  if (rest) nodes.push(rest);
  return nodes;
}

/** `{{name}}` replaced by its example; without one the variable stays. */
export function fillWhatsAppVariables(
  value: string,
  prefix: string,
  values: Readonly<Record<string, string>>,
): string {
  return value.replace(
    /\{\{\s*([^{}]*?)\s*\}\}/gu,
    (whole, name: string) => values[`${prefix}.${name}`]?.trim() || whole,
  );
}
