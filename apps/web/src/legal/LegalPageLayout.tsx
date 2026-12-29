import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ChatCircleIcon as ChatCircle } from "@phosphor-icons/react/ChatCircle";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { PrinterIcon as Printer } from "@phosphor-icons/react/Printer";
import { ShieldCheckIcon as ShieldCheck } from "@phosphor-icons/react/ShieldCheck";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { useEffect, useState, type ComponentType } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { AcademyLogo } from "../components/AcademyLogo";
import { useBrand } from "../store/academyBrand";
import { useEmbedMode } from "../shell/embedMode";
import type { LegalDocument } from "./legalDocument";
import { leaveLegalPages } from "./legalReturn";
import { LEGAL_PAGES, legalPageTitle, type LegalPagePath } from "./legalPages";

const PAGE_ICONS: Record<
  LegalPagePath,
  ComponentType<{ className?: string; weight?: "regular" | "bold" }>
> = {
  "/terms": FileText,
  "/privacy": ShieldCheck,
  "/policies": ArrowCounterClockwise,
  "/community-guidelines": UsersThree,
  "/about": Info,
  "/contact": EnvelopeSimple,
  "/delete-account": Trash,
};

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

const GROUP_LABEL =
  "px-3 pb-2 text-[11px] font-bold tracking-[0.11em] text-(--muted) uppercase";

// Printed (Print or save as PDF), a page is black on white whatever theme is
// on screen: the browser leaves out the dark backgrounds but kept the dark
// theme's light grey text, and the logo, drawn in the text colour, came out
// white on white. Every colour on these pages is one of these tokens, so
// giving them a light palette here is enough; the logo, in `--text`, is
// then the black one the light theme shows. Backgrounds are printed as
// they are now set (a button's white text stays on its own colour).
const PRINT_COLORS = [
  "print:[color-scheme:light] print:[print-color-adjust:exact]",
  "print:[--canvas:#fff] print:[--header:#fff] print:[--surface:#fff]",
  "print:[--text:#000] print:[--text-secondary:#1a1a1a] print:[--muted:#3f3f46]",
  "print:[--accent:#1d4ed8] print:[--accent-ink:#1d4ed8] print:[--accent-hover:#1e40af]",
  "print:[--accent-border:#1d4ed8] print:[--accent-soft:#e0e7ff] print:[--on-accent:#fff]",
  "print:[--border:#d4d4d8] print:[--border-strong:#a1a1aa]",
  "print:[--selected:#eef2ff] print:[--hover:transparent]",
].join(" ");

// The document's own markup carries no classes:
// its sections, lists, tables and links are styled from here.
const PROSE = [
  "text-base leading-[1.75] text-(--text-secondary)",
  "[&_p]:mb-3.5",
  "[&_a]:font-semibold [&_a]:text-(--accent-ink,var(--accent)) [&_a]:underline [&_a]:underline-offset-4 [&_a:hover]:text-(--text)",
  "[&_strong]:font-semibold [&_strong]:text-(--text)",
  "[&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-[17px] [&_h3]:font-bold [&_h3]:text-(--text)",
  "[&_ul]:mb-3.5 [&_ul]:flex [&_ul]:flex-col [&_ul]:gap-2.5 [&_ul>li]:relative [&_ul>li]:pl-5 [&_ul>li]:leading-[1.65]",
  "[&_ul>li]:before:absolute [&_ul>li]:before:top-[0.68em] [&_ul>li]:before:left-0.5 [&_ul>li]:before:size-1.5 [&_ul>li]:before:rounded-full [&_ul>li]:before:bg-(--accent) [&_ul>li]:before:content-['']",
  "[&_ol]:mb-3.5 [&_ol]:list-decimal [&_ol]:space-y-2.5 [&_ol]:pl-6 [&_ol>li]:pl-1 [&_ol>li]:marker:font-semibold [&_ol>li]:marker:text-(--accent-ink,var(--accent))",
  "[&_address]:not-italic",
  "[&_table]:my-4 [&_table]:block [&_table]:w-full [&_table]:overflow-x-auto [&_table]:rounded-xl [&_table]:border [&_table]:border-(--border) [&_table]:text-sm [&_table]:leading-6",
  "[&_th]:bg-(--surface) [&_th]:px-3.5 [&_th]:py-2.5 [&_th]:text-left [&_th]:font-semibold [&_th]:text-(--text) [&_th]:align-top",
  "[&_td]:border-t [&_td]:border-(--border) [&_td]:px-3.5 [&_td]:py-2.5 [&_td]:align-top",
  "[&_section]:scroll-mt-[max(1.5rem,var(--app-inset-top))] [&_section]:border-t [&_section]:border-(--border) [&_section]:pt-8.5 [&_section]:pb-5",
  "[&_h2]:mb-3.5 [&_h2]:flex [&_h2]:items-baseline [&_h2]:gap-3.5 [&_h2]:text-[19px] sm:[&_h2]:text-[22px] [&_h2]:leading-[1.3] [&_h2]:font-bold [&_h2]:tracking-[-0.01em] [&_h2]:text-(--text)",
  "[&_h2>span]:shrink-0 [&_h2>span]:text-[13px] [&_h2>span]:font-bold [&_h2>span]:text-(--accent-ink,var(--accent)) [&_h2>span]:tabular-nums",
].join(" ");

/** The id of the section being read: the last whose top has passed a line near the top of the window. */
function useCurrentSection(sections: LegalDocument["sections"]) {
  const [current, setCurrent] = useState(sections[0]?.id);
  useEffect(() => {
    const update = () => {
      let next = sections[0]?.id;
      for (const { id } of sections) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= 120) next = id;
      }
      setCurrent(next);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [sections]);
  return current;
}

function Logo() {
  const { name } = useBrand();
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        className="inline-flex h-8 w-auto text-(--text) [&_svg]:h-full [&_svg]:w-auto"
        role="img"
        aria-label={name}
      >
        <AcademyLogo className="inline-flex h-8 items-center [&_.academy-name]:max-w-48 [&_img]:max-w-40" />
      </span>
      <span className="text-base font-medium text-(--muted)">Legal</span>
    </span>
  );
}

/**
 * Out of the legal pages, to the app page the reader opened them from,
 * however many legal pages they read since; opened directly (a link from
 * outside, a new tab), to the home page.
 */
function BackButton() {
  const navigate = useNavigate();
  const { key } = useLocation();
  const cameFromApp = key !== "default";
  const { name } = useBrand();
  const className = `inline-flex size-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-(--border-strong,var(--border)) bg-(--surface) text-sm font-semibold text-(--text) no-underline transition-colors hover:bg-(--hover) sm:w-auto sm:max-w-64 sm:pr-4 sm:pl-3 ${FOCUS_RING}`;
  const content = (
    <>
      <ArrowLeft className="size-4.5 shrink-0" weight="bold" />
      <span
        // Cutting off shaves the last letter of a name that fits.
        className={`hidden sm:inline ${name.length > 20 ? "truncate" : ""}`}
      >
        {cameFromApp ? "Back" : `Back to ${name}`}
      </span>
    </>
  );
  return cameFromApp ? (
    <button
      type="button"
      aria-label="Back"
      onClick={() => leaveLegalPages(navigate)}
      className={className}
    >
      {content}
    </button>
  ) : (
    <Link to="/" aria-label={`Back to ${name}`} className={className}>
      {content}
    </Link>
  );
}

function SideNavigation({ currentPath }: { currentPath: string }) {
  const { legacy } = useBrand();
  return (
    <nav
      aria-label="Legal pages"
      className="sticky top-[max(1.5rem,var(--app-inset-top))] hidden w-55 shrink-0 flex-col gap-1 self-start lg:flex"
    >
      {(["policies", "company"] as const).map((group) => (
        <div key={group} className="flex flex-col gap-1 not-first:pt-5">
          <div className={GROUP_LABEL}>
            {group === "policies" ? "Policies" : "Company"}
          </div>
          {LEGAL_PAGES.filter((page) => page.group === group).map((page) => {
            const Icon = PAGE_ICONS[page.path];
            const current = page.path === currentPath;
            return (
              <Link
                key={page.path}
                replace
                to={page.path}
                aria-current={current ? "page" : undefined}
                className={`flex h-11 items-center gap-3 rounded-[10px] border px-3 text-sm no-underline transition-colors ${FOCUS_RING} ${
                  current
                    ? "border-(--accent-border) bg-(--selected) font-semibold text-(--text)"
                    : "border-transparent font-medium text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
                }`}
              >
                <Icon
                  className={`size-4.5 shrink-0 ${current ? "text-(--accent-ink,var(--accent))" : "text-(--muted)"}`}
                />
                {legalPageTitle(page, legacy)}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function PageChips({ currentPath }: { currentPath: string }) {
  return (
    <nav
      aria-label="Legal pages"
      // The insets sit outside the row that scrolls, so no chip passes
      // beside the camera on its way.
      className="border-b border-(--border) pr-(--app-inset-right) pl-(--app-inset-left) lg:hidden"
    >
      <div className="flex gap-2 overflow-x-auto px-5 py-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {LEGAL_PAGES.map((page) => {
          const current = page.path === currentPath;
          return (
            <Link
              key={page.path}
              replace
              to={page.path}
              aria-current={current ? "page" : undefined}
              className={`inline-flex h-10 shrink-0 items-center rounded-full border px-4 text-[13px] whitespace-nowrap no-underline ${FOCUS_RING} ${
                current
                  ? "border-(--accent-border) bg-(--selected) font-semibold text-(--text)"
                  : "border-(--border) bg-(--surface) font-medium text-(--text-secondary)"
              }`}
            >
              {page.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

function SectionLinks({
  sections,
  current,
}: {
  sections: LegalDocument["sections"];
  current: string | undefined;
}) {
  return sections.map((section) => {
    const active = section.id === current;
    return (
      <a
        key={section.id}
        href={`#${section.id}`}
        aria-current={active ? "location" : undefined}
        className={`flex min-h-9 items-center border-l-2 py-1 pl-3.5 text-[13px] leading-[1.4] no-underline transition-colors hover:text-(--text) ${FOCUS_RING} ${
          active
            ? "border-(--accent) font-semibold text-(--text)"
            : "border-(--border) font-medium text-(--muted)"
        }`}
      >
        {section.title}
      </a>
    );
  });
}

/**
 * A legal document as its page shows it: the heading, the effective date,
 * the introduction, the "On this page" list (on narrower screens, or always
 * with `alwaysShowContents`, as the Platform editor's preview does) and the
 * numbered sections.
 */
export function LegalArticle({
  document: page,
  alwaysShowContents = false,
}: {
  document: LegalDocument;
  alwaysShowContents?: boolean;
}) {
  return (
    <>
      <div className="text-[11px] font-bold tracking-[0.15em] text-(--accent-ink,var(--accent)) uppercase sm:text-xs">
        Legal
      </div>
      <h1 className="mt-2 text-[32px] leading-[1.15] font-extrabold tracking-[-0.025em] text-(--text) sm:mt-2.5 sm:text-[44px]">
        {page.heading}
      </h1>
      {page.effective ? (
        <p className="mt-3 flex items-center gap-2 text-[13px] text-(--muted) sm:mt-4 sm:text-sm">
          <CalendarBlank className="size-4 shrink-0" />
          {page.effective}
        </p>
      ) : null}
      <div className="mt-4.5 text-[15px] leading-[1.7] sm:mt-5.5 sm:text-[17px] [&_a]:font-semibold [&_a]:text-(--accent-ink,var(--accent)) [&_a]:underline [&_a]:underline-offset-4 [&_p]:mb-3">
        {page.intro}
      </div>

      {page.sections.length > 1 ? (
        <details
          className={`group mt-5 rounded-2xl border border-(--border) bg-(--surface) ${alwaysShowContents ? "" : "xl:hidden"}`}
        >
          <summary
            className={`flex min-h-12 cursor-pointer list-none items-center justify-between rounded-2xl px-4.5 text-sm font-semibold text-(--text) [&::-webkit-details-marker]:hidden ${FOCUS_RING}`}
          >
            On this page
            <CaretDown
              className="size-4 text-(--muted) transition-transform group-open:rotate-180"
              weight="bold"
            />
          </summary>
          <div className="flex flex-col px-4.5 pb-3">
            {page.sections.map((section, index) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="flex min-h-10 items-center gap-3 py-1 text-sm text-(--text-secondary) no-underline"
              >
                <span className="w-5 shrink-0 text-xs font-bold text-(--accent-ink,var(--accent)) tabular-nums">
                  {String(index + 1).padStart(2, "0")}
                </span>
                {section.title}
              </a>
            ))}
          </div>
        </details>
      ) : null}

      <div className={`mt-7 sm:mt-10 ${PROSE}`}>{page.body}</div>
    </>
  );
}

/**
 * A legal or company page (Terms of Service, Privacy Policy, …), open to
 * anyone outside the app's shell: a bar back to the app, the pages' own
 * navigation, the document with its sections numbered and listed under
 * "On this page", and a way to write to support.
 */
export function LegalPageLayout({
  document: page,
}: {
  document: LegalDocument;
}) {
  const current = useCurrentSection(page.sections);
  const onContactPage = page.path === "/contact";
  const brand = useBrand();
  const { supportEmail } = brand;
  // In the VS Code panel the page is the document alone.
  const embedded = useEmbedMode();

  return (
    <div
      className={`flex min-h-dvh flex-col bg-(--canvas) text-(--text-secondary) ${PRINT_COLORS}`}
    >
      {!embedded && (
        <header className="border-b border-(--border) bg-(--header,var(--surface)) pt-(--app-inset-top) pr-(--app-inset-right) pl-(--app-inset-left)">
          {/* Laid out like the page below: on a wide screen the back button
            takes the side menu's column, so the logo starts where the
            content does. */}
          <div className="mx-auto flex h-15 w-full max-w-340 items-center gap-2 px-2 sm:h-auto sm:gap-4 sm:px-8 sm:py-3.5 lg:justify-between lg:gap-14">
            <div className="flex shrink-0 items-center lg:w-55">
              <BackButton />
            </div>
            <span
              aria-hidden="true"
              className="hidden h-6 w-px bg-(--border) sm:block lg:hidden"
            />
            <span className="flex-1 pl-1.5 sm:pl-0 lg:max-w-180">
              <Logo />
            </span>
            {/* The "On this page" column's room, so the logo sits over the
              text column as the page spreads its columns apart. */}
            <span
              aria-hidden="true"
              className="hidden w-55 shrink-0 xl:block"
            />
          </div>
        </header>
      )}

      {!embedded && <PageChips currentPath={page.path} />}

      {/* As wide as the bars' content above and below, which sits between
          the side insets. */}
      <div className="mx-auto flex w-full max-w-[calc(85rem+var(--app-inset-left)+var(--app-inset-right))] flex-1 items-start justify-between gap-14 pt-7 pr-[calc(1.25rem+var(--app-inset-right))] pb-16 pl-[calc(1.25rem+var(--app-inset-left))] sm:pr-[calc(2rem+var(--app-inset-right))] sm:pl-[calc(2rem+var(--app-inset-left))] lg:pt-12">
        {!embedded && <SideNavigation currentPath={page.path} />}

        <main className="min-w-0 max-w-180 flex-1">
          <LegalArticle document={page} />

          {supportEmail ? (
            <div className="mt-6 flex flex-wrap items-center gap-4 rounded-2xl border border-(--border) bg-(--surface) p-5 sm:p-6">
              <div className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-(--accent-soft) sm:flex">
                <ChatCircle className="size-5 text-(--accent-ink,var(--accent))" />
              </div>
              <div className="min-w-50 flex-1">
                <div className="text-[15px] font-bold text-(--text) sm:text-base">
                  Have a question?
                </div>
                <div className="mt-1 text-[13px] leading-[1.55] text-(--muted) sm:text-sm">
                  Write to us at{" "}
                  <a
                    href={`mailto:${supportEmail}`}
                    className="font-semibold text-(--text-secondary) underline underline-offset-4 hover:text-(--text)"
                  >
                    {supportEmail}
                  </a>{" "}
                  and we&rsquo;ll get back to you.
                </div>
              </div>
              {onContactPage ? (
                <a
                  href={`mailto:${supportEmail}`}
                  className={`inline-flex h-11.5 w-full items-center justify-center rounded-xl bg-(--accent) px-5 text-sm font-bold text-(--on-accent) no-underline transition-colors hover:bg-(--accent-hover,var(--accent)) sm:h-11 sm:w-auto ${FOCUS_RING}`}
                >
                  Email us
                </a>
              ) : (
                <Link
                  replace
                  to="/contact"
                  className={`inline-flex h-11.5 w-full items-center justify-center rounded-xl bg-(--accent) px-5 text-sm font-bold text-(--on-accent) no-underline transition-colors hover:bg-(--accent-hover,var(--accent)) sm:h-11 sm:w-auto ${FOCUS_RING}`}
                >
                  Contact us
                </Link>
              )}
            </div>
          ) : null}
        </main>

        <aside
          aria-label="On this page"
          className="sticky top-[max(1.5rem,var(--app-inset-top))] hidden max-h-[calc(100dvh-max(1.5rem,var(--app-inset-top))-max(1.5rem,var(--app-inset-bottom)))] w-55 shrink-0 flex-col gap-0.5 self-start overflow-y-auto xl:flex"
        >
          {page.sections.length > 1 ? (
            <>
              <div className="pb-2.5 text-[11px] font-bold tracking-[0.11em] text-(--muted) uppercase">
                On this page
              </div>
              <SectionLinks sections={page.sections} current={current} />
            </>
          ) : null}
          <button
            type="button"
            onClick={() => window.print()}
            className={`mt-5 inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-(--border) bg-transparent text-[13px] font-semibold text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) ${FOCUS_RING}`}
          >
            <Printer className="size-4" />
            Print or save as PDF
          </button>
        </aside>
      </div>

      {!embedded && (
        <footer className="border-t border-(--border) bg-(--surface) pr-(--app-inset-right) pl-(--app-inset-left)">
          <div className="mx-auto flex w-full max-w-340 flex-col-reverse gap-2.5 px-5 pt-5 pb-[max(2rem,var(--app-inset-bottom))] text-[13px] text-(--muted) sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-8 sm:pb-[max(1.25rem,var(--app-inset-bottom))]">
            <span className="wrap-anywhere">
              © 2026{" "}
              {brand.companyName || brand.legacy?.companyName || brand.name}.
              All rights reserved.
            </span>
            <span className="flex flex-wrap gap-x-5 gap-y-2">
              {LEGAL_PAGES.map((link) => (
                <Link
                  key={link.path}
                  replace
                  to={link.path}
                  aria-current={link.path === page.path ? "page" : undefined}
                  className={`no-underline hover:text-(--text) ${FOCUS_RING} ${
                    link.path === page.path
                      ? "text-(--text-secondary)"
                      : "text-(--muted)"
                  }`}
                >
                  {link.label}
                </Link>
              ))}
            </span>
          </div>
        </footer>
      )}
    </div>
  );
}
