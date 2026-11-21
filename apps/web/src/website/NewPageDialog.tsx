import { useState } from "react";
import {
  sitePageSlugSchema,
  type SiteLook,
  type SitePageType,
} from "@veolms/contracts";
import { Checkbox } from "../components/Checkbox";
import { BrowserIcon as Browser } from "@phosphor-icons/react/Browser";
import { getApiError } from "../lib/api-error";
import { useCreateWebsitePage, useSaveWebsiteLook } from "../services/website";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import { inputClass } from "../workshops/workshopHelpers";
import { slugify } from "./websiteHelpers";

/** What a new page starts from: a template, or nothing. */
export interface NewPageStart {
  templateId: string | null;
  name: string;
  pageType: SitePageType;
  /** The template's own style, which the site may take. */
  look?: SiteLook;
}

/** Asks for the new page's name and address, then makes it. */
export function NewPageDialog({
  start,
  onClose,
  onCreated,
}: {
  start: NewPageStart;
  onClose: () => void;
  onCreated: (pageId: string) => void;
}) {
  const create = useCreateWebsitePage();
  const saveLook = useSaveWebsiteLook();
  // A new site takes the template's style; it can be undone for a while.
  const [useStyle, setUseStyle] = useState(Boolean(start.look));
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const address = slugEdited ? slug : slugify(title);
  const addressOk = sitePageSlugSchema.safeParse(address).success;

  async function submit() {
    setError(null);
    if (!title.trim() || !addressOk) {
      setError("Give the page a name and an address.");
      return;
    }
    try {
      const created = await create.mutateAsync({
        title: title.trim(),
        slug: address,
        type: start.pageType,
        ...(start.templateId ? { templateId: start.templateId } : {}),
      });
      if (useStyle && start.look) await saveLook.mutateAsync(start.look);
      onCreated(created.page.id);
    } catch (failure) {
      setError(getApiError(failure).message);
    }
  }

  return (
    <ConfirmActionModal
      id="website-new-page"
      isOpen
      isPending={create.isPending || saveLook.isPending}
      onClose={onClose}
      onConfirm={() => void submit()}
      icon={Browser}
      title="Name your page"
      description={
        start.templateId
          ? `Starts from the ${start.name} template. You can change every section.`
          : "Starts empty. Add the sections you want."
      }
      cancelLabel="Cancel"
      confirmLabel="Add page"
      pendingLabel="Adding…"
    >
      <div className="grid gap-4 text-left">
        <label className="grid gap-1 text-sm font-medium text-(--text)">
          Page name
          <input
            className={`${inputClass} w-full`}
            value={title}
            maxLength={120}
            placeholder="Diwali offer"
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium text-(--text)">
          Address
          <span className="flex items-center gap-1">
            <span className="text-sm text-(--muted)">/</span>
            <input
              className={`${inputClass} w-full font-mono`}
              value={address}
              maxLength={60}
              aria-invalid={address.length > 0 && !addressOk}
              onChange={(event) => {
                setSlugEdited(true);
                setSlug(event.target.value.toLowerCase());
              }}
            />
          </span>
        </label>
        {start.look ? (
          <Checkbox
            checked={useStyle}
            onCheckedChange={setUseStyle}
            label={`Use the ${start.name} style (theme, fonts and colours) for my whole site`}
          />
        ) : null}
        {error ? <p className="m-0 text-sm text-rose-500">{error}</p> : null}
      </div>
    </ConfirmActionModal>
  );
}
