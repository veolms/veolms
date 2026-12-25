import { SealCheckIcon as SealCheck } from "@phosphor-icons/react/SealCheck";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import type { AiConsentPreviewResponse } from "@veolms/contracts";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { AuthBrandMark } from "../auth/AuthBrandPanel";
import { AuthPageFrame } from "../auth/AuthPageFrame";
import { AUTH_CARD_HEADING_ID } from "../auth/authFlow";
import { loginButtonClasses, LoginHeading } from "../auth/LoginCardParts";
import { CheckboxIndicator } from "../components/Checkbox";
import { cn } from "../lib/utils";
import { productName } from "../routing/routeDescriptors";

/** The card's second voice: quieter than its text, easier to read than muted. */
export const softTextClasses =
  "text-[color-mix(in_srgb,var(--muted)_74%,var(--text))]";

/** The sign-in card with this page's heading; every state stands on it. */
export function ConsentCard({
  title,
  note,
  children,
}: {
  title: ReactNode;
  note: ReactNode;
  children?: ReactNode;
}) {
  return (
    <AuthPageFrame>
      <section
        aria-labelledby={AUTH_CARD_HEADING_ID}
        className="grid w-full min-w-0 gap-4 text-[0.9375rem] leading-5.5 text-(--text) sm:gap-5"
      >
        <AuthBrandMark className="block w-33 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full" />
        <div className="wrap-anywhere [&_h1]:text-balance">
          <LoginHeading
            title={title}
            subtitle={<span className={softTextClasses}>{note}</span>}
          />
        </div>
        {children}
      </section>
    </AuthPageFrame>
  );
}

/** A state with nothing to allow: what is wrong, and the one way on. */
export function ConsentStop({
  title,
  note,
  to,
  action,
}: {
  title: ReactNode;
  note: string;
  to: string;
  action: string;
}) {
  return (
    <ConsentCard title={title} note={note}>
      <Link
        className={cn(loginButtonClasses.base, loginButtonClasses.primary)}
        to={to}
      >
        {action}
      </Link>
    </ConsentCard>
  );
}

/** Where the answer goes, in large letters, and whether the app is known. */
export function ReturnAddress({ app }: { app: AiConsentPreviewResponse }) {
  return (
    <div className="rounded-[14px] bg-[color-mix(in_srgb,var(--text)_5%,var(--surface))] px-4 py-3.5 text-sm leading-5 sm:px-4.5 sm:py-4">
      <p className={cn("m-0", softTextClasses)}>Sends you back to</p>
      <p
        className={cn(
          "m-0 mt-0.5 font-bold tracking-[-0.5px] wrap-anywhere text-(--text)",
          app.onThisComputer
            ? "text-[1.4375rem] leading-7.5"
            : "text-[1.6875rem] leading-8.5",
        )}
      >
        {app.onThisComputer ? "an app on this computer" : app.returnHost}
      </p>
      {app.onThisComputer ? (
        <p className={cn("m-0", softTextClasses)}>({app.returnHost})</p>
      ) : null}
      {app.checked ? (
        <p className="m-0 mt-2.5 flex gap-2 font-semibold text-[#2fbf8a] [:root[data-theme=light]_&]:text-[#08764f]">
          <SealCheck
            aria-hidden
            className="mt-px shrink-0"
            size={19}
            weight="fill"
          />
          Checked: from {app.checkedFrom}
        </p>
      ) : (
        <>
          <p className="m-0 mt-2.5 flex gap-2 font-semibold text-[#f5b83d] [:root[data-theme=light]_&]:text-[#8f5200]">
            <Warning
              aria-hidden
              className="mt-px shrink-0"
              size={19}
              weight="fill"
            />
            Unverified app
          </p>
          <p className={cn("m-0 mt-1 pl-6.75 wrap-anywhere", softTextClasses)}>
            It calls itself “{app.appName}”, but {productName} cannot check
            that. Allow it only if you started this yourself just now.
          </p>
        </>
      )}
    </div>
  );
}

/** One thing the app may do. Without `onChange` it is always on. */
export function PermissionRow({
  title,
  help,
  checked,
  onChange,
}: {
  title: string;
  help: string;
  checked: boolean;
  onChange?: (checked: boolean) => void;
}) {
  return (
    <label
      className={cn(
        "relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl px-2.5 py-2",
        onChange &&
          "cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)]",
      )}
    >
      <input
        checked={checked}
        className="peer sr-only"
        disabled={!onChange}
        onChange={(event) => onChange?.(event.target.checked)}
        type="checkbox"
      />
      <CheckboxIndicator
        checked={checked}
        className={cn(
          "mt-0.5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--accent)",
          !onChange &&
            "border-transparent! bg-[color-mix(in_srgb,var(--text)_16%,transparent)]! text-(--text)!",
        )}
      />
      <span>
        <span className="block font-semibold">{title}</span>
        <span className={cn("block text-sm leading-5", softTextClasses)}>
          {help}
        </span>
      </span>
    </label>
  );
}
