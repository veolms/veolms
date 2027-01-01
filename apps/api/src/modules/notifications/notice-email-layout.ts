import {
  button,
  divider,
  emailColors,
  escapeHtml,
  heading,
  layout,
  paragraph,
  smallPrint,
} from "@veolms/services/email";

interface NoticeLink {
  url: string;
  label: string;
}

/**
 * A notification email's page: the same shell as every other email, so it
 * carries the academy's logo (or, without one, its name).
 */
export function noticeEmailHtml({
  brand,
  subject,
  lines,
  action,
  link = null,
  settingsUrl,
}: {
  brand: { name: string; logoUrl: string | null };
  subject: string;
  lines: readonly string[];
  action: NoticeLink | null;
  /** A second, quieter link under the button. */
  link?: NoticeLink | null;
  settingsUrl: string;
}): string {
  const body = [
    heading(subject),
    ...lines.map((line) => paragraph(escapeHtml(line))),
    action ? button(action.url, action.label) : "",
    link
      ? paragraph(
          `<a href="${escapeHtml(link.url)}" style="color:${emailColors.accent}">${escapeHtml(link.label)}</a>`,
          { last: true },
        )
      : "",
    divider(),
    smallPrint(
      `You can choose which emails you receive in your <a href="${escapeHtml(settingsUrl)}" style="color:${emailColors.faint}">notification settings</a>.`,
    ),
  ].join("");
  return layout({
    academyName: brand.name,
    logoUrl: brand.logoUrl,
    title: subject,
    preheader: lines[0] ?? subject,
    bodyHtml: body,
    footer: `Sent by ${escapeHtml(brand.name)}.`,
  });
}
