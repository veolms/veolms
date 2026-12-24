import type { ComponentType, ReactNode } from "react";

import { Button } from "../components/Button";
import { cn } from "../lib/utils";
import { surfaceClass } from "../workshops/workshopHelpers";

export type ChipTone = "green" | "amber" | "red" | "plain" | "accent";

export const dividerClass =
  "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

export const divideClass =
  "divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)]";

const chipTones: Record<ChipTone, string> = {
  green: "bg-emerald-500/12 text-emerald-500",
  amber: "bg-amber-500/14 text-amber-600",
  red: "bg-rose-500/12 text-rose-500",
  accent: "bg-(--accent)/12 text-(--accent)",
  plain: "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--muted)",
};

export function StatusChip({
  tone,
  children,
}: {
  tone: ChipTone;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex w-fit max-w-full shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
        chipTones[tone],
      )}
    >
      {children}
    </span>
  );
}

/** A card's header row: its title, one line, and its actions. */
export function CardHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3 sm:px-7 sm:py-5",
        dividerClass,
      )}
    >
      <div className="min-w-0">
        <h2 className="m-0 text-base font-bold tracking-tight text-(--text) sm:text-lg">
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 mb-0 text-xs text-(--muted)">{description}</p>
        ) : null}
      </div>
      {children ? (
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      ) : null}
    </div>
  );
}

const OptionalMark = () => (
  <span className="text-sm font-normal text-(--muted)"> • Optional</span>
);

/** A link to Meta's own pages, opened beside this one. */
export function TextLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-(--accent) no-underline hover:underline"
    >
      {children}
    </a>
  );
}

/** One card of an editor: a title, a line and its fields. */
export function EditorCard({
  title,
  optional = false,
  description,
  children,
  className,
}: {
  title: string;
  optional?: boolean;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn(surfaceClass, "grid min-w-0 gap-4 p-4 sm:p-5", className)}
    >
      <div>
        <h2 className="m-0 text-lg leading-6 font-bold text-(--text)">
          {title}
          {optional ? <OptionalMark /> : null}
        </h2>
        {description ? (
          <p className="mt-1.5 mb-0 text-sm leading-5 text-(--text)">
            {description}
          </p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function FieldLabel({
  htmlFor,
  id,
  children,
  optional = false,
  info,
  hint,
}: {
  htmlFor?: string;
  id?: string;
  children: ReactNode;
  optional?: boolean;
  /** An `InfoHint` beside the words. */
  info?: ReactNode;
  /** The character count, or "Optional". */
  hint?: ReactNode;
}) {
  const Label = htmlFor ? "label" : "span";
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3">
      <span className="flex min-w-0 items-center gap-1">
        <Label
          id={id}
          htmlFor={htmlFor}
          className="block min-w-0 text-[13px] font-semibold text-(--text)"
        >
          {children}
          {optional ? (
            <span className="font-normal text-(--muted)"> • Optional</span>
          ) : null}
        </Label>
        {info}
      </span>
      {hint ? (
        <span className="shrink-0 text-[12px] text-(--muted)">{hint}</span>
      ) : null}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  text,
  children,
}: {
  icon: ComponentType<{ size?: number; weight?: "bold" }>;
  title: string;
  text: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="grid place-items-center px-4 py-10 text-center sm:p-14">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-(--accent)/10 text-(--accent)">
        <Icon size={24} weight="bold" />
      </span>
      <h3 className="mt-3 mb-0 text-base font-semibold text-(--text)">
        {title}
      </h3>
      <p className="mt-1 mb-0 max-w-sm text-[13px] leading-5 text-(--muted)">
        {text}
      </p>
      {children ? (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {children}
        </div>
      ) : null}
    </div>
  );
}

export function LoadFailed({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="grid place-items-center p-10 text-center">
      <p className="m-0 text-sm text-(--muted)">{text}</p>
      <div className="mt-3">
        <Button variant="quiet" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

export function ErrorBanner({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="m-0 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-500"
    >
      {children}
    </p>
  );
}

/** Said when what was typed earlier is back in the form. */
export function RestoredNotice({
  children = "Your unsaved changes are back.",
  onStartOver,
}: {
  children?: ReactNode;
  onStartOver: () => void;
}) {
  return (
    <NoticeBanner>
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span role="status">{children}</span>
        <button
          type="button"
          onClick={onStartOver}
          className="min-h-6 cursor-pointer border-none bg-transparent p-0 text-[13px] font-semibold text-(--accent) hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          Start over
        </button>
      </span>
    </NoticeBanner>
  );
}

export function NoticeBanner({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[13px] leading-5 text-(--text)">
      {children}
    </p>
  );
}
