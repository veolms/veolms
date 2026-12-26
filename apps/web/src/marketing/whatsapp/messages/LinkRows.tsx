import {
  whatsAppTrackedLinks,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";

import { Checkbox } from "../../../components/Checkbox";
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

/** The titles of the course just picked and of the one before it. */
export interface PickedCourse {
  title: string;
  previous: string | undefined;
}

function LinkRow({
  id,
  title,
  link,
  onChange,
}: {
  id: string;
  title: string;
  link: LinkFields;
  onChange: (link: LinkFields, course?: PickedCourse) => void;
}) {
  const options = useMarketingAudienceOptions().data;
  const course = link.to === "course";
  const items = (course ? options?.courses : options?.workshops) ?? [];
  const titleOf = (id: string) => items.find((item) => item.id === id)?.title;
  const what = course ? "Course" : "Live session";
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0">
        <FieldLabel htmlFor={id}>{title}</FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect<LinkFields["to"]>
            id={id}
            value={link.to}
            onValueChange={(to) => {
              const previous = course ? titleOf(link.itemId) : undefined;
              onChange(
                { ...NEW_LINK, to, url: link.url },
                previous ? { title: "", previous } : undefined,
              );
            }}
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
              onValueChange={(itemId) => {
                onChange(
                  { ...link, itemId },
                  course
                    ? {
                        title: titleOf(itemId) ?? "",
                        previous: titleOf(link.itemId),
                      }
                    : undefined,
                );
              }}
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
        <Checkbox
          checked={link.checkout}
          onCheckedChange={(checkout) => onChange({ ...link, checkout })}
          label="Go straight to payment"
          className="-ml-2.5 w-fit sm:col-span-2"
        />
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
  /** `key` is the button the course was picked for. */
  onChange: (
    links: Record<string, LinkFields>,
    course?: PickedCourse & { key: string },
  ) => void;
}) {
  return whatsAppTrackedLinks(draft).map((link) => (
    <LinkRow
      key={link.key}
      id={`whatsapp-link-${link.key}`}
      title={linkTitle(link)}
      link={links[link.key] ?? NEW_LINK}
      onChange={(next, course) =>
        onChange(
          { ...links, [link.key]: next },
          course && { ...course, key: link.key },
        )
      }
    />
  ));
}
