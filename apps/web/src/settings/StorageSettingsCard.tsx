import { useCallback, useEffect, useState } from "react";
import { HardDrivesIcon as HardDrives } from "@phosphor-icons/react/HardDrives";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import {
  clearPreviewChunkCache,
  getPreviewChunkCacheUsage,
} from "@veolms/video-player/preview-cache";
import {
  getSegmentCacheUsage,
  resolveSegmentCacheBudget,
} from "../learning/player/segmentCacheBudget";
import {
  clearChatMediaCache,
  getChatMediaUsage,
  onChatMediaCleared,
  resolveChatMediaBudget,
  type ChatMediaUsage,
} from "../lib/chatMediaCache";
import { isAppleTouch } from "../lib/appleTouch";
import { queryClient } from "../lib/query-client";
import { useWebContributions } from "../lib/web-contributions";
import {
  clearSavedPages,
  getSavedPagesSize,
} from "../services/offlinePageCopies";
import { useUnsentCount } from "../services/unsent";
import { useAuthStore } from "../store/auth.store";

export function formatStorageSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function StorageRow({
  label,
  size,
  note,
  extra,
  onClear,
}: {
  label: string;
  size: number | null;
  note: string;
  extra?: string;
  onClear: () => Promise<void>;
}) {
  const [clearing, setClearing] = useState(false);
  return (
    <div className="settings-learning-toggle-row">
      <span className="settings-learning-toggle-row__copy">
        <strong>
          {label}
          <span className="ml-2 font-semibold whitespace-nowrap text-(--text-secondary) tabular-nums">
            {size === null ? "…" : formatStorageSize(size)}
          </span>
        </strong>
        <small>{note}</small>
        {extra ? <small>{extra}</small> : null}
      </span>
      <button
        type="button"
        disabled={clearing || !size}
        aria-busy={clearing}
        aria-label={`Clear ${label.toLowerCase()}`}
        onClick={() => {
          setClearing(true);
          void onClear().finally(() => setClearing(false));
        }}
        className="inline-flex min-h-9 items-center gap-2 justify-self-end rounded-lg border border-(--border) bg-(--surface) px-3 text-sm! font-semibold text-(--text) transition-colors hover:border-[color-mix(in_srgb,var(--accent)_45%,var(--border))] hover:bg-(--surface-strong) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-50"
      >
        <Trash size={16} aria-hidden="true" />
        {clearing ? "Clearing…" : "Clear"}
      </button>
    </div>
  );
}

/** "Photos 12 MB · Videos 340 MB · Automatic limit: 1 GB on this device". */
function chatMediaDetails(
  usage: ChatMediaUsage | null,
  budget: number | null,
): string | undefined {
  const parts: string[] = [];
  if (usage && usage.bytes > 0) {
    parts.push(`Photos ${formatStorageSize(usage.photoBytes)}`);
    parts.push(`Videos ${formatStorageSize(usage.videoBytes)}`);
  }
  if (budget !== null) {
    parts.push(`Automatic limit: ${formatStorageSize(budget)} on this device`);
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** Safari on an iPhone or iPad, not the app opened from the Home Screen. */
const mayBeEmptiedByBrowser = () =>
  isAppleTouch() && !window.matchMedia("(display-mode: standalone)").matches;

/**
 * What this device keeps: lesson video, seek previews, chat photos and
 * videos, pages to open without the internet, and whatever plugins add (downloads). Clearing here leaves
 * downloads and what is not sent yet alone, unlike clearing the site's data
 * in the browser.
 */
export function StorageSettingsCard() {
  const [videoBytes, setVideoBytes] = useState<number | null>(null);
  const [previewBytes, setPreviewBytes] = useState<number | null>(null);
  const [budget, setBudget] = useState<number | null>(null);
  const [chatMedia, setChatMedia] = useState<ChatMediaUsage | null>(null);
  const [chatBudget, setChatBudget] = useState<number | null>(null);
  const [pagesBytes, setPagesBytes] = useState<number | null>(null);
  const userId = useAuthStore((state) => state.user?.id);
  const unsent = useUnsentCount();
  const contributions = useWebContributions();
  const rows = (contributions.settingsRows ?? []).filter(
    (row) => row.section === "storage",
  );

  const refresh = useCallback(() => {
    void getSegmentCacheUsage().then((usage) => setVideoBytes(usage.bytes));
    setPreviewBytes(getPreviewChunkCacheUsage().bytes);
    void getChatMediaUsage().then(setChatMedia);
    if (userId) void getSavedPagesSize(userId).then(setPagesBytes);
  }, [userId]);

  useEffect(() => {
    refresh();
    void resolveSegmentCacheBudget().then(setBudget);
    void resolveChatMediaBudget().then(setChatBudget);
    // Emptied in another tab (or by signing out there).
    return onChatMediaCleared(refresh);
  }, [refresh]);

  return (
    <section
      className="settings-learning-card"
      aria-labelledby="storage-heading"
    >
      <header className="settings-learning-card__heading">
        <HardDrives size={21} weight="duotone" />
        <h3 id="storage-heading">Storage on this device</h3>
      </header>
      <div className="settings-learning-card__rows">
        <StorageRow
          label="Video cache"
          size={videoBytes}
          note="Lessons you watched, kept so they play again without downloading."
          extra={
            budget === null
              ? undefined
              : `Automatic limit: ${formatStorageSize(budget)} on this device`
          }
          onClear={async () => {
            const { clearSegmentCache } =
              await import("../learning/player/segmentCache");
            await clearSegmentCache();
            refresh();
          }}
        />
        <StorageRow
          label="Seek previews"
          size={previewBytes}
          note="Pictures shown while you move along a lesson's timeline."
          onClear={async () => {
            await clearPreviewChunkCache();
            refresh();
          }}
        />
        <StorageRow
          label="Chat media"
          size={chatMedia?.bytes ?? null}
          note="Photos and videos you opened in chats, kept so they open again without downloading."
          extra={chatMediaDetails(chatMedia, chatBudget)}
          onClear={async () => {
            await clearChatMediaCache();
            refresh();
          }}
        />
        {userId && pagesBytes !== null ? (
          <StorageRow
            label="Saved pages"
            size={pagesBytes}
            note="Pages you opened, kept so they open without internet. After clearing, each is kept again when you next open it online."
            onClear={async () => {
              await clearSavedPages(queryClient, userId);
              refresh();
            }}
          />
        ) : null}
        {rows.map(({ id, component: Row }) => (
          <Row key={id} />
        ))}
      </div>
      {unsent > 0 ? (
        <p className="m-0 mt-3 text-xs leading-5 text-(--text-secondary)">
          <strong className="text-(--text)">
            {unsent === 1
              ? "1 thing you did here is not sent yet."
              : `${unsent} things you did here are not sent yet.`}
          </strong>{" "}
          Clearing here does not delete {unsent === 1 ? "it" : "them"}.
        </p>
      ) : null}
      {mayBeEmptiedByBrowser() ? (
        <p className="m-0 mt-3 text-xs leading-5 text-(--text-secondary)">
          The browser may delete everything kept here after 7 days without a
          visit. To avoid that, tap Share, then Add to Home Screen, and open the
          app from there.
        </p>
      ) : null}
    </section>
  );
}
