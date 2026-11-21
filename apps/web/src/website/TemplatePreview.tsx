import { useEffect, useMemo, useRef, useState } from "react";
import type { SiteLook } from "@veolms/contracts";
import {
  renderSitePage,
  templatePage,
  type SiteTemplate,
} from "@veolms/site-render";
import { useAcademyBrand } from "../services/academy";
import { useWebsiteCourseCards } from "../services/website";
import { editorRenderContext } from "./websiteHelpers";

/** The width a computer shows a page at, and a phone. */
const DESKTOP_WIDTH = 1280;
const PHONE_WIDTH = 390;

/**
 * A template drawn as it will look, in the site's own theme and with the
 * academy's courses, once at computer width and once at phone width. Its
 * own chunk: the page renderer loads only when templates are browsed.
 */
export default function TemplatePreview({
  template,
  look,
}: {
  template: SiteTemplate;
  look: SiteLook;
}) {
  const brand = useAcademyBrand();
  const courseCards = useWebsiteCourseCards();
  const academyName = brand.data?.name ?? "Your academy";
  const courses = courseCards.data?.courses;
  const html = useMemo(() => {
    // "template": as visitors will see it, with its sample quotes.
    const context = {
      ...editorRenderContext({
        academyName,
        courses: courses ?? [],
        pages: [],
      }),
      mode: "template" as const,
    };
    const document = templatePage(template, template.name, look.themeId);
    // A picture of the page: no scroll bar at the side of it.
    return renderSitePage({ document, look, context }).html.replace(
      "</head>",
      "<style>html{scrollbar-width:none}html::-webkit-scrollbar{display:none}</style></head>",
    );
  }, [academyName, courses, look, template]);

  // On a phone the computer view would be too small to read: the page is
  // shown as a phone shows it.
  const wide = useWideScreen();
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 sm:gap-4">
      {wide ? (
        <ScaledFrame
          html={html}
          width={DESKTOP_WIDTH}
          title={`${template.name} on a computer`}
          className="rounded-xl"
        />
      ) : null}
      <ScaledFrame
        html={html}
        width={PHONE_WIDTH}
        title={`${template.name} on a phone`}
        className={
          wide
            ? "w-36 rounded-[18px]"
            : "col-span-2 mx-auto w-full max-w-72 rounded-[18px]"
        }
      />
    </div>
  );
}

const WIDE_QUERY = "(min-width: 640px)";

function useWideScreen(): boolean {
  const [wide, setWide] = useState(
    () =>
      typeof window !== "undefined" && window.matchMedia(WIDE_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY);
    const change = () => setWide(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return wide;
}

/**
 * A page at its real width, shrunk to fit the box it is in. Scripts run
 * (entrance motion reveals sections), sandboxed away from the admin.
 */
function ScaledFrame({
  html,
  width,
  title,
  className,
}: {
  html: string;
  width: number;
  title: string;
  className: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 0, height: 0 });
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    // The page fills the box: as tall, at its own width, as the box is.
    const measure = () => {
      const scale = box.clientWidth / width;
      setSize({ scale, height: scale > 0 ? box.clientHeight / scale : 0 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div
      ref={boxRef}
      className={`relative h-[clamp(16rem,52vh,34rem)] overflow-hidden border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-(--canvas) ${className}`}
    >
      {size.scale > 0 ? (
        <iframe
          title={title}
          sandbox="allow-scripts"
          srcDoc={html}
          tabIndex={-1}
          className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
          style={{
            width,
            height: size.height,
            transform: `scale(${size.scale})`,
          }}
        />
      ) : null}
    </div>
  );
}
