import { useEffect, useRef } from "react";
import type { MediaProcessingSection } from "../../routing/tabSessionState";
import { PlatformMediaWorkersTab } from "./PlatformMediaWorkersTab";
import { PlatformTranscodingTab } from "./PlatformTranscodingTab";
import { PlatformVideoTab } from "./PlatformVideoTab";

/**
 * Platform → Media processing: the site's processing settings (Video
 * processing), the transcoding profiles and the running media workers,
 * one after another, each under its own title. A link to one section
 * (`/platform/transcoding`) scrolls it into view.
 */
export function PlatformMediaProcessingTab({
  sections,
  focusSection,
  setNotice,
}: {
  /** The sections this person may see, in order. */
  sections: readonly MediaProcessingSection[];
  /** The section a link asked for, scrolled to once it is drawn. */
  focusSection?: MediaProcessingSection;
  setNotice?: (message: string) => void;
}) {
  const sectionRefs = useRef<
    Partial<Record<MediaProcessingSection, HTMLElement | null>>
  >({});

  useEffect(() => {
    if (!focusSection || focusSection === sections[0]) return;
    sectionRefs.current[focusSection]?.scrollIntoView({ block: "start" });
  }, [focusSection, sections]);

  return (
    <div className="flex flex-col gap-8">
      {sections.map((section) => (
        <section
          key={section}
          ref={(element) => {
            sectionRefs.current[section] = element;
          }}
          className="scroll-mt-24"
        >
          {section === "settings" ? (
            <PlatformVideoTab setNotice={setNotice} />
          ) : section === "profiles" ? (
            <PlatformTranscodingTab setNotice={setNotice} />
          ) : (
            <PlatformMediaWorkersTab />
          )}
        </section>
      ))}
    </div>
  );
}
