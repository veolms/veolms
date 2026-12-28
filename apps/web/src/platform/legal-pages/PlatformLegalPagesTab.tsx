import {
  LEGAL_PAGE_SLUGS,
  type LegalPage,
  type LegalPageSlug,
} from "@veolms/contracts";
import { about } from "@veolms/contracts/legal-page-defaults/about";
import { communityGuidelines } from "@veolms/contracts/legal-page-defaults/community-guidelines";
import { contact } from "@veolms/contracts/legal-page-defaults/contact";
import { deleteAccount } from "@veolms/contracts/legal-page-defaults/delete-account";
import type { LegalPageDefault } from "@veolms/contracts/legal-page-defaults/fill";
import { policies } from "@veolms/contracts/legal-page-defaults/policies";
import { privacy } from "@veolms/contracts/legal-page-defaults/privacy";
import { terms } from "@veolms/contracts/legal-page-defaults/terms";
import { useMemo, useRef, useState } from "react";
import { LEGAL_PAGES } from "../../legal/legalPages";
import { useLegalPages } from "../../services/legal-pages";
import { SETTINGS_SELECT_TRIGGER } from "../../settings/SettingsControls";
import { askFirst } from "../../shell/askFirst";
import { useBrand } from "../../store/academyBrand";
import { ThemedSelect, type ThemedSelectOption } from "../../ThemedSelect";
import { PlatformSettingsStatus } from "../PlatformSettingsStatus";
import { StaticSiteRebuildSection } from "../StaticSiteRebuildSection";
import { LegalPageForm } from "./LegalPageForm";

const DEFAULT_TEXTS: Record<LegalPageSlug, LegalPageDefault> = {
  terms,
  privacy,
  policies,
  "community-guidelines": communityGuidelines,
  about,
  contact,
  "delete-account": deleteAccount,
};

/** The page's name as the legal pages' own menu shows it. */
function pageName(slug: LegalPageSlug) {
  return LEGAL_PAGES.find((page) => page.path === `/${slug}`)?.title ?? slug;
}

/**
 * The legal and company pages (Terms, Privacy, Refund & Cancellation, …):
 * an administrator rewrites one in Markdown, checks it in the preview and
 * saves it; the public pages are then built again so visitors and search
 * engines get the new text in the page itself.
 */
export function PlatformLegalPagesTab({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const brand = useBrand();
  const query = useLegalPages();
  const [slug, setSlug] = useState<LegalPageSlug>("policies");
  const unsavedRef = useRef(false);
  const builtIn = useMemo(() => DEFAULT_TEXTS[slug](brand), [slug, brand]);
  const choosePage = (next: LegalPageSlug) => {
    if (next === slug) return;
    if (!unsavedRef.current) {
      setSlug(next);
      return;
    }
    askFirst(
      {
        title: "Leave without saving?",
        description: `Your changes to ${pageName(slug)} are not saved yet. If you open ${pageName(next)}, they are lost.`,
        confirmLabel: "Leave",
      },
      () => setSlug(next),
    );
  };
  const saved = new Map<LegalPageSlug, LegalPage>(
    (query.data?.pages ?? []).map((page) => [page.slug, page]),
  );
  const options: readonly ThemedSelectOption<LegalPageSlug>[] =
    LEGAL_PAGE_SLUGS.map((value) => [
      value,
      pageName(value),
      {
        subtitle: saved.has(value) ? "Edited here" : "Default text",
      },
    ]);

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>Legal pages</h2>
          <p>
            The policy pages anyone can open from the menu and footer. Saving a
            page builds that page again, so visitors and search engines see the
            new text a few minutes later.
          </p>
        </div>
      </header>

      {query.data ? (
        <>
          <div className="flex flex-col gap-1.5 sm:max-w-sm">
            <label
              htmlFor="platform-legal-page"
              className="text-[13px] font-medium text-(--text)"
            >
              Page
            </label>
            <ThemedSelect
              id="platform-legal-page"
              ariaLabel="Page to edit"
              triggerClassName={SETTINGS_SELECT_TRIGGER}
              value={slug}
              options={options}
              onValueChange={choosePage}
            />
          </div>
          <LegalPageForm
            // A new page starts a new draft.
            key={slug}
            slug={slug}
            name={pageName(slug)}
            builtIn={builtIn}
            saved={saved.get(slug) ?? null}
            unsavedRef={unsavedRef}
            setNotice={setNotice}
          />
          <StaticSiteRebuildSection />
        </>
      ) : (
        <PlatformSettingsStatus
          isError={query.isError}
          onRetry={() => void query.refetch()}
        />
      )}
    </div>
  );
}
