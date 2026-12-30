import { ImageIcon as Image } from "@phosphor-icons/react/Image";
import type { SupportAttachment } from "@veolms/contracts/support";
import { useState } from "react";

import { supportFileUrl } from "../../services/support";

/**
 * A picture sent with a report: its top part, and all of it in the same place
 * after a press. Shown whole, its name opens the file by itself.
 */
export function ReportPicture({ picture }: { picture: SupportAttachment }) {
  const [whole, setWhole] = useState(false);
  const name = (
    <>
      <Image size={15} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{picture.fileName}</span>
    </>
  );
  const nameClasses =
    "absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-lg bg-black/72 px-2.25 py-1 text-xs/4.25 font-semibold text-white";
  return (
    <div className="relative mt-3 overflow-hidden rounded-xl bg-black/80">
      <button
        type="button"
        aria-expanded={whole}
        aria-label={`Picture ${picture.fileName}, show all of it`}
        onClick={() => setWhole(!whole)}
        className="block w-full cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)"
      >
        <img
          src={supportFileUrl(picture.url)}
          alt=""
          className={`block w-full opacity-92 hover:opacity-100 ${whole ? "h-auto" : "h-37.5 object-cover object-top"}`}
        />
      </button>
      {whole ? (
        <a
          href={supportFileUrl(picture.url)}
          target="_blank"
          rel="noreferrer"
          title="Open the file in a new tab"
          className={`${nameClasses} underline underline-offset-3 focus-visible:outline-2 focus-visible:outline-white max-[780px]:min-h-10`}
        >
          {name}
        </a>
      ) : (
        <span className={`${nameClasses} pointer-events-none`}>{name}</span>
      )}
    </div>
  );
}
