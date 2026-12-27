import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type { LessonResource } from "@veolms/contracts";
import { LessonResourceIcon } from "../courses/lesson-resources/LessonResourceIcon";
import { toLessonResourceItem } from "../courses/lesson-resources/lessonResourceItem";
import type { LessonResourceDownloadStatus } from "./useLessonResourceDownloads";

/** A lesson resource as a row shows it. */
export type LessonResourceRowItem = ReturnType<typeof toLessonResourceItem> & {
  fileName: string;
  meta: string;
};

export function toLessonResourceRowItems(
  resources: readonly LessonResource[],
): LessonResourceRowItem[] {
  return resources.map((resource) => {
    const item = toLessonResourceItem(resource);
    return {
      ...item,
      fileName: resource.mediaAsset?.originalFilename || item.name,
      // The size is only known when the API sends the file's details.
      meta:
        item.sizeBytes === undefined
          ? item.type
          : `${item.type} · ${item.size}`,
    };
  });
}

/**
 * What one resource row shows: its file icon, name, a line about where its
 * download stands, and the status glyph. The caller makes it a button or a
 * menu item.
 */
export function ResourceRow({
  item,
  status,
}: {
  item: LessonResourceRowItem;
  status: LessonResourceDownloadStatus | undefined;
}) {
  return (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--text)_7%,transparent)]">
        <LessonResourceIcon
          name={item.fileName}
          mimeType={item.mimeType}
          size={20}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.82rem] font-semibold text-(--text)">
          {item.name}
        </span>
        <span className="block truncate text-[0.72rem] text-(--muted)">
          {status === "failed"
            ? "Couldn't download. Try again."
            : status === "needsInternet"
              ? "Needs the internet."
              : status === "signInRequired"
                ? "Log in to download this resource."
                : status === "accessRequired"
                  ? "Enroll in this course to download."
                  : item.meta}
        </span>
      </span>
      <ResourceDownloadGlyph status={status} />
    </>
  );
}

function ResourceDownloadGlyph({
  status,
}: {
  status: LessonResourceDownloadStatus | undefined;
}) {
  const className = "mr-1 shrink-0";
  if (status === "downloading") {
    return (
      <CircleNotch
        size={17}
        className={`${className} animate-spin text-(--muted)`}
        aria-hidden="true"
      />
    );
  }
  if (status === "done") {
    return (
      <Check
        size={17}
        weight="bold"
        className={`${className} text-(--success)`}
        aria-hidden="true"
      />
    );
  }
  if (status === "signInRequired" || status === "accessRequired") {
    return (
      <LockSimple
        size={17}
        weight="fill"
        className={`${className} text-(--muted)`}
        aria-hidden="true"
      />
    );
  }
  if (status === "failed" || status === "needsInternet") {
    return (
      <WarningCircle
        size={17}
        weight="fill"
        className={`${className} text-(--danger)`}
        aria-hidden="true"
      />
    );
  }
  return (
    <DownloadSimple
      size={17}
      weight="bold"
      className={`${className} text-(--muted) transition-colors duration-150 group-hover/resource:text-(--text)`}
      aria-hidden="true"
    />
  );
}
