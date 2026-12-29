import { useBrand } from "../store/academyBrand";

const initialOf = (name: string) =>
  [...name.trim()][0]?.toLocaleUpperCase() ?? "";

/**
 * The academy's wordmark: its uploaded logo, else its name.
 * `withInitial` adds the letter the collapsed sidebar shows in place of a
 * name.
 */
export function AcademyLogo({
  className,
  withInitial = false,
}: {
  className?: string;
  withInitial?: boolean;
}) {
  const { name, logoUrl, legacy } = useBrand();
  if (legacy && !logoUrl) {
    return (
      <span
        aria-hidden="true"
        className={className}
        dangerouslySetInnerHTML={{ __html: legacy.logoSvg }}
      />
    );
  }
  return (
    <span aria-hidden="true" className={className}>
      {logoUrl ? (
        <img
          src={logoUrl}
          alt=""
          className="h-full w-full object-contain object-left"
        />
      ) : (
        <>
          {/* Two short lines before a long name is cut. */}
          <span className="academy-name flex h-full items-center text-[15px] leading-[18px] font-bold">
            <span className="line-clamp-2 break-words">{name}</span>
          </span>
          {withInitial ? (
            <span className="academy-initial hidden text-center text-2xl leading-[38px] font-bold">
              {initialOf(name)}
            </span>
          ) : null}
        </>
      )}
    </span>
  );
}

/** The square icon where only one fits: the tab and the loading screen. */
export function useAcademyIcon(): string {
  const { logoUrl, legacy } = useBrand();
  return legacy?.iconUrl ?? logoUrl ?? "/static/app-icon-192.png";
}
