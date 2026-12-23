import { InfoIcon as Info } from "@phosphor-icons/react/Info";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../components/ui/popover";

/** The small "i" beside a label, with a line that explains it. */
export function InfoHint({ about, text }: { about: string; text: string }) {
  return (
    <Popover backDismiss={false}>
      <PopoverTrigger
        type="button"
        openOnHover
        aria-label={`About ${about}`}
        className="relative inline-grid size-5 cursor-pointer place-items-center rounded-full border-none bg-transparent align-middle text-(--text) before:absolute before:-inset-2.5 focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        <Info size={14} weight="fill" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-64 p-3 text-[12px] leading-5 text-(--text)"
      >
        {text}
      </PopoverContent>
    </Popover>
  );
}
