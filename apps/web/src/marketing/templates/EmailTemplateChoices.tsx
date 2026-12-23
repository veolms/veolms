import type { MarketingTemplateKey, MarketingTheme } from "@veolms/contracts";
import { useState } from "react";

import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { cn } from "../../lib/utils";
import {
  useEmailTemplate,
  useEmailTemplates,
  useReadyEmailTemplate,
} from "../../services/marketing";
import { TEMPLATE_CHOICES } from "../marketingHelpers";
import { ChoicesSkeleton } from "../MarketingSkeletons";
import { SearchField } from "../SearchField";
import { TemplateThumb } from "./TemplateThumb";

/** A ready-made template, or one of the academy's own. */
export type EmailTemplateChoice =
  | { type: "ready"; key: MarketingTemplateKey }
  | { type: "template"; id: string };

export const BLANK_TEMPLATE: EmailTemplateChoice = {
  type: "ready",
  key: "blank",
};

/** What the chosen template holds, once it has loaded. */
export function useEmailTemplateContent(choice: EmailTemplateChoice | null) {
  const own = useEmailTemplate(choice?.type === "template" ? choice.id : null);
  const ready = useReadyEmailTemplate(
    choice?.type === "ready" ? choice.key : null,
  );
  return choice?.type === "template" ? own : ready;
}

function Choice({
  theme,
  title,
  text,
  chosen,
  onChoose,
}: {
  theme: MarketingTheme;
  title: string;
  text: string;
  chosen: boolean;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      onClick={onChoose}
      className={cn(
        "flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-(--accent)",
        chosen
          ? "border-(--accent) bg-(--accent)/8"
          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-transparent hover:border-(--accent)/40",
      )}
    >
      <TemplateThumb theme={theme} />
      <span className="min-w-0">
        <span className="line-clamp-2 text-[13px] font-semibold break-words text-(--text)">
          {title}
        </span>
        <span className="mt-0.5 block truncate text-xs text-(--muted)">
          {text}
        </span>
      </span>
    </button>
  );
}

const groupTitle = "m-0 text-[13px] font-semibold text-(--muted)";
const grid = "grid gap-2 @lg:grid-cols-2";

/** The academy's own email templates, then the ready-made ones, searched. */
export function EmailTemplateChoices({
  value,
  onChange,
  onManage,
  className,
}: {
  value: EmailTemplateChoice | null;
  onChange: (choice: EmailTemplateChoice) => void;
  /** Opens the academy's own templates, to add, edit or delete one. */
  onManage?: () => void;
  /** The scrolling part's size, in a dialog. */
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const list = useEmailTemplates(search, "updated");
  const own = list.data?.pages.flatMap((page) => page.templates) ?? [];
  const words = search.toLowerCase();
  const ready = TEMPLATE_CHOICES.filter((choice) =>
    `${choice.title} ${choice.description}`.toLowerCase().includes(words),
  );
  return (
    <div className="grid min-w-0 gap-3">
      <SearchField
        label="Search templates"
        value={search}
        onSearch={setSearch}
      />
      <div
        role="radiogroup"
        aria-label="Email templates"
        className={cn("@container grid min-w-0 content-start gap-3", className)}
      >
        {own.length || (onManage && !search) ? (
          <div className="flex min-h-6 items-center justify-between gap-3">
            <h3 className={groupTitle}>Your templates</h3>
            {onManage ? (
              <button
                type="button"
                onClick={onManage}
                className="cursor-pointer rounded border-none bg-transparent px-1 text-[13px] font-semibold text-(--accent) hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)"
              >
                {own.length ? "Add or edit" : "Create template"}
              </button>
            ) : null}
          </div>
        ) : null}
        {own.length ? (
          <>
            <div className={grid}>
              {own.map((template) => (
                <Choice
                  key={template.id}
                  theme={template.theme}
                  title={template.name}
                  text={template.subject || "No subject yet"}
                  chosen={
                    value?.type === "template" && value.id === template.id
                  }
                  onChoose={() =>
                    onChange({ type: "template", id: template.id })
                  }
                />
              ))}
            </div>
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="templates"
              loading={
                <ChoicesSkeleton label="Loading more templates" count={2} />
              }
            />
          </>
        ) : list.isError ? (
          <p role="alert" className="m-0 text-[13px] text-rose-500">
            Your templates couldn’t load.
          </p>
        ) : null}
        {ready.length ? (
          <>
            <h3 className={groupTitle}>Ready-made</h3>
            <div className={grid}>
              {ready.map((choice) => (
                <Choice
                  key={choice.key}
                  theme={choice.theme}
                  title={choice.title}
                  text={choice.description}
                  chosen={value?.type === "ready" && value.key === choice.key}
                  onChoose={() => onChange({ type: "ready", key: choice.key })}
                />
              ))}
            </div>
          </>
        ) : null}
        {!own.length && !ready.length && !list.isFetching ? (
          <p className="m-0 py-6 text-center text-[13px] text-(--muted)">
            Nothing matches.
          </p>
        ) : null}
      </div>
    </div>
  );
}
