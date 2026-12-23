import {
  whatsAppTrackedLinks,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";

import { useMarketingAudienceOptions } from "../../../services/marketing";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { FieldLabel } from "../../marketingUi";
import { NEW_LINK, linkTitle, type LinkFields } from "./messageFields";

const PLACES: readonly (readonly [LinkFields["to"], string])[] = [
  ["course", "A course"],
  ["workshop", "A live session"],
  ["address", "Another web page"],
];

function LinkRow({
  id,
  title,
  link,
  onChange,
}: {
  id: string;
  title: string;
  link: LinkFields;
  onChange: (link: LinkFields) => void;
}) {
  const options = useMarketingAudienceOptions().data;
  const course = link.to === "course";
  const items = (course ? options?.courses : options?.workshops) ?? [];
  const what = course ? "Course" : "Live session";
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0">
        <FieldLabel htmlFor={id}>{title}</FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect<LinkFields["to"]>
            id={id}
            value={link.to}
            onValueChange={(to) => onChange({ ...NEW_LINK, to, url: link.url })}
            options={PLACES}
            ariaLabel={title}
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      {link.to === "address" ? (
        <div className="min-w-0">
          <FieldLabel htmlFor={`${id}-url`}>Web address</FieldLabel>
          <input
            id={`${id}-url`}
            type="url"
            value={link.url}
            maxLength={2000}
            placeholder="https://"
            onChange={(event) => onChange({ ...link, url: event.target.value })}
            className={`${fieldClass} w-full`}
          />
        </div>
      ) : (
        <div className="min-w-0">
          <FieldLabel htmlFor={`${id}-item`}>{what}</FieldLabel>
          <div className={`${fieldClass} flex w-full items-center`}>
            <ThemedSelect
              id={`${id}-item`}
              value={link.itemId}
              onValueChange={(itemId) => onChange({ ...link, itemId })}
              options={[
                ["", course ? "Choose a course" : "Choose a live session"],
                ...items.map((item) => [item.id, item.title] as const),
              ]}
              searchable={items.length > 8}
              searchPlaceholder="Search"
              ariaLabel={what}
              triggerClassName={selectTriggerClass}
            />
          </div>
        </div>
      )}
      {course ? (
        <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2.5 text-[13px] text-(--text) sm:col-span-2">
          <input
            type="checkbox"
            checked={link.checkout}
            onChange={(event) =>
              onChange({ ...link, checkout: event.target.checked })
            }
            className="size-4 accent-(--accent)"
          />
          Go straight to payment
        </label>
      ) : null}
    </div>
  );
}

/** Where each tracked button takes people. */
export function LinkRows({
  draft,
  links,
  onChange,
}: {
  draft: WhatsAppTemplateDraft;
  links: Record<string, LinkFields>;
  onChange: (links: Record<string, LinkFields>) => void;
}) {
  return whatsAppTrackedLinks(draft).map((link) => (
    <LinkRow
      key={link.key}
      id={`whatsapp-link-${link.key}`}
      title={linkTitle(link)}
      link={links[link.key] ?? NEW_LINK}
      onChange={(next) => onChange({ ...links, [link.key]: next })}
    />
  ));
}
