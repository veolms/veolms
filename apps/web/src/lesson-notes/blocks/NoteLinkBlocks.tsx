import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import {
  isAllowedNoteLink,
  type NoteBookmarkBlock as NoteBookmarkBlockData,
  type NoteEmbedBlock as NoteEmbedBlockData,
} from "@veolms/contracts";
import { NOTE_CARD_CLASS } from "./noteBlockStyles";
import {
  noteEmbedPlayerUrl,
  noteEmbedProviderName,
  noteLinkHost,
} from "./noteEmbedSource";

function NoteLinkCard({
  url,
  title,
  description,
}: {
  url: string;
  title: string;
  description?: string;
}) {
  const host = noteLinkHost(url);
  const content = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-semibold text-(--text)">
          {title || host}
        </span>
        <ArrowSquareOut
          size={14}
          weight="bold"
          aria-hidden="true"
          className="shrink-0 text-(--muted)"
        />
      </span>
      {description ? (
        <span className="mt-0.5 line-clamp-2 text-[0.875rem] leading-snug text-(--text-secondary)">
          {description}
        </span>
      ) : null}
      <span className="mt-1 truncate text-[0.8125rem] text-(--muted)">
        {host}
      </span>
    </>
  );
  const className = `my-1 flex min-w-0 flex-col px-4 py-3 ${NOTE_CARD_CLASS}`;
  // Checked on save; checked again so only http, https and mailto link out.
  if (!isAllowedNoteLink(url)) {
    return <div className={className}>{content}</div>;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${className} transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)`}
    >
      {content}
    </a>
  );
}

export function NoteBookmarkBlock({ block }: { block: NoteBookmarkBlockData }) {
  return (
    <NoteLinkCard
      url={block.url}
      title={block.title}
      description={block.description}
    />
  );
}

/**
 * A video from YouTube, Vimeo or Loom plays in the note, in a sandboxed
 * frame from the provider's player address. Other embeds (CodePen, Figma
 * and the rest) are links to the page for now.
 */
export function NoteEmbedBlock({ block }: { block: NoteEmbedBlockData }) {
  const playerUrl = noteEmbedPlayerUrl(block);
  const providerName = noteEmbedProviderName(block.provider);
  if (!playerUrl) {
    return <NoteLinkCard url={block.url} title={`Open in ${providerName}`} />;
  }
  return (
    <div className="my-1 aspect-video w-full overflow-hidden rounded-lg bg-black">
      <iframe
        src={playerUrl}
        title={`${providerName} video`}
        loading="lazy"
        allow="fullscreen; picture-in-picture; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
        className="size-full border-0"
      />
    </div>
  );
}
