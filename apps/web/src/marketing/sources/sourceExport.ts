import type { MarketingSources, SourceResults } from "@veolms/contracts";

import { CHANNEL_LOOKS } from "./channels";

const RESULT_HEADERS = ["Visitors", "Orders", "Sales", "Currency", "Free"];

const resultCells = ({ visitors, sales, freeOrders }: SourceResults) => [
  visitors,
  sales.orders,
  sales.amount / 100,
  sales.currency,
  freeOrders,
];

/** The page's three source tables, for the CSV. */
export function sourceSections({
  channels,
  links,
  templates,
}: MarketingSources) {
  return [
    {
      title: "Where buyers come from",
      headers: ["Channel", ...RESULT_HEADERS],
      rows: channels.map((row) => [
        CHANNEL_LOOKS[row.channel].label,
        ...resultCells(row),
      ]),
    },
    {
      title: "Links",
      headers: ["Link", "Address", "Shared on", ...RESULT_HEADERS],
      rows: links.map((row) => [
        row.name ?? "",
        row.path,
        row.channel ? CHANNEL_LOOKS[row.channel].label : "",
        ...resultCells(row),
      ]),
    },
    {
      title: "WhatsApp templates",
      headers: ["Template", "Language", ...RESULT_HEADERS],
      rows: templates.map((row) => [
        row.name,
        row.language,
        ...resultCells(row),
      ]),
    },
  ];
}
