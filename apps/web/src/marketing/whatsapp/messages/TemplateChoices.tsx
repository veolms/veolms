import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { useState } from "react";

import { InfiniteListEnd } from "../../../components/InfiniteListEnd";
import { cn } from "../../../lib/utils";
import { useWhatsAppTemplates } from "../../../services/whatsapp-marketing";
import { ChoicesSkeleton } from "../../MarketingSkeletons";
import { SearchField } from "../../SearchField";
import {
  CATEGORY_LABELS,
  WHATSAPP_NEW_TEMPLATE_PATH,
  languageName,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";

/** The active WhatsApp templates, searched; only those can be sent. */
export function TemplateChoices({
  value,
  onChange,
  onNavigatePage,
  hideCreate = false,
}: Pick<WhatsAppScreenProps, "onNavigatePage"> & {
  value: string | null;
  onChange: (templateId: string) => void;
  /** Where a new template can't be started from. */
  hideCreate?: boolean;
}) {
  const [search, setSearch] = useState("");
  const list = useWhatsAppTemplates({
    status: "approved",
    search: search || undefined,
  });
  const templates = (
    list.data?.pages.flatMap((page) => page.templates) ?? []
  ).filter((template) => !template.locked);
  return (
    <div className="grid min-w-0 gap-3">
      <SearchField
        label="Search templates"
        value={search}
        onSearch={setSearch}
      />
      <div
        role="radiogroup"
        aria-label="Active templates"
        className="@container grid min-w-0 gap-2"
      >
        {list.isPending ? <ChoicesSkeleton label="Loading templates" /> : null}
        <div className="grid gap-2 @lg:grid-cols-2">
          {templates.map((template) => (
            <button
              key={template.id}
              type="button"
              role="radio"
              aria-checked={value === template.id}
              onClick={() => onChange(template.id)}
              className={cn(
                "min-h-14 min-w-0 cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-(--accent)",
                value === template.id
                  ? "border-(--accent) bg-(--accent)/8"
                  : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-transparent hover:border-(--accent)/40",
              )}
            >
              <span className="block text-[13px] font-semibold break-all text-(--text)">
                {template.name}
              </span>
              <span className="mt-0.5 block text-xs text-(--muted)">
                {CATEGORY_LABELS[template.category]} ·{" "}
                {languageName(template.language)}
              </span>
            </button>
          ))}
        </div>
        <InfiniteListEnd
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          label="templates"
          loading={<ChoicesSkeleton label="Loading more templates" count={2} />}
        />
      </div>
      {list.isError ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          The templates couldn’t load.
        </p>
      ) : templates.length === 0 && !list.isPending ? (
        <p
          role="status"
          className="m-0 py-4 text-center text-[13px] text-(--muted)"
        >
          {search ? "Nothing matches." : "No active template yet."}
        </p>
      ) : null}
      {hideCreate ? null : (
        <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-(--muted)">
          <Info size={16} aria-hidden="true" className="shrink-0" />
          Meta checks each new template first.
          <button
            type="button"
            onClick={() => onNavigatePage?.(WHATSAPP_NEW_TEMPLATE_PATH)}
            className="min-h-8 cursor-pointer border-none bg-transparent p-0 text-[13px] font-semibold text-(--accent) hover:underline"
          >
            Create template
          </button>
        </p>
      )}
    </div>
  );
}
