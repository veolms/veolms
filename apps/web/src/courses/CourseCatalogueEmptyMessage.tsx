import type { ComponentType } from "react";
import { SignInIcon as SignIn } from "@phosphor-icons/react/SignIn";

export type EmptyStateIcon = ComponentType<{
  size?: number;
  weight?: "duotone" | "regular";
  className?: string;
  "aria-hidden"?: boolean;
}>;

export interface EmptyStateCopy {
  Icon: EmptyStateIcon;
  title: string;
  body: string;
  action?: { label: string; onClick: () => void; Icon?: EmptyStateIcon };
  /** A quieter second way on, under the main action. */
  secondary?: { label: string; onClick: () => void };
}

/** How an empty course list looks: an icon, a few words and a way on. */
export function CourseCatalogueEmptyMessage({
  copy,
}: {
  copy: EmptyStateCopy;
}) {
  const { Icon } = copy;
  return (
    <div className="mt-6 grid min-h-90 place-items-center content-center px-6 text-center">
      <Icon
        size={34}
        // The sign-in arrow's duotone fill is a box behind the arrow that
        // reads as a stray square; it is drawn as an outline only.
        weight={Icon === SignIn ? "regular" : "duotone"}
        className="text-(--accent-ink,var(--accent))"
        aria-hidden
      />
      <h2 className="mt-3 text-base font-semibold text-(--text)">
        {copy.title}
      </h2>
      <p className="mt-1.5 max-w-sm text-[0.82rem] leading-6 text-(--muted)">
        {copy.body}
      </p>
      {copy.action ? (
        <button
          type="button"
          className={`mt-4 inline-flex items-center justify-center gap-2 rounded-(--control-radius-action) bg-(--accent) font-semibold text-(--on-accent) hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) ${
            copy.secondary
              ? "mt-5 min-h-11 min-w-40 px-6 text-sm shadow-[0_8px_22px_color-mix(in_srgb,var(--accent-shadow)_55%,transparent)]"
              : "min-h-10 px-4 text-[0.8rem]"
          }`}
          data-control-radius-action
          onClick={copy.action.onClick}
        >
          {copy.action.Icon ? (
            <copy.action.Icon size={18} weight="regular" aria-hidden />
          ) : null}
          {copy.action.label}
        </button>
      ) : null}
      {copy.secondary ? (
        <p className="mt-3 text-[0.8rem] text-(--muted)">
          New here?{" "}
          <button
            type="button"
            className="font-semibold text-(--accent-ink,var(--accent)) underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            onClick={copy.secondary.onClick}
          >
            {copy.secondary.label}
          </button>
        </p>
      ) : null}
    </div>
  );
}
