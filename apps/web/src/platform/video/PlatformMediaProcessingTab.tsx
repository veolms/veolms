import { FilterChips } from "../../components/FilterChips";
import type { MediaProcessingSection } from "../../routing/tabSessionState";
import { PlatformMediaWorkersTab } from "./PlatformMediaWorkersTab";
import { PlatformTranscodingTab } from "./PlatformTranscodingTab";
import { PlatformVideoTab } from "./PlatformVideoTab";

const SECTION_LABELS: Readonly<Record<MediaProcessingSection, string>> = {
  settings: "Settings",
  profiles: "Transcoding profiles",
  workers: "Media workers",
};

/**
 * Platform → Media processing: the site's processing settings, the
 * transcoding profiles and the running media workers, one section at a
 * time under a row of chips. Each section keeps its own address, so the
 * chips change the route.
 */
export function PlatformMediaProcessingTab({
  sections,
  section,
  onSelectSection,
  setNotice,
}: {
  /** The sections this person may open, in order. */
  sections: readonly MediaProcessingSection[];
  section: MediaProcessingSection;
  onSelectSection: (section: MediaProcessingSection) => void;
  setNotice?: (message: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {sections.length > 1 ? (
        <FilterChips
          items={sections.map((id) => ({ id, label: SECTION_LABELS[id] }))}
          value={section}
          onChange={onSelectSection}
          ariaLabel="Media processing sections"
          wrap
        />
      ) : null}
      {section === "settings" ? (
        <PlatformVideoTab setNotice={setNotice} />
      ) : section === "profiles" ? (
        <PlatformTranscodingTab setNotice={setNotice} />
      ) : (
        <PlatformMediaWorkersTab />
      )}
    </div>
  );
}
