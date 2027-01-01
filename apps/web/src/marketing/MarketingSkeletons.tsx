import { useLocation } from "react-router";

import { elevatedCardClasses } from "../components/ElevatedCard";
import { PageHeading } from "../components/PageHeading";
import { cn } from "../lib/utils";

/*
 * What Marketing shows until its first answer: the shape and size of what
 * comes, so nothing moves. The page's own one is part of the first download,
 * so this file imports little.
 */

const edgeClass = "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";
const cardClass = `${elevatedCardClasses} min-w-0 overflow-hidden`;
const times = (count: number) => Array.from({ length: count }, (_, i) => i);

export function Bone({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block animate-pulse rounded-md bg-(--text)/8 motion-reduce:animate-none",
        className,
      )}
    />
  );
}

interface RowsProps {
  rows?: number;
  /** Lines of text in a row. */
  lines?: 2 | 3;
  /** A small picture before the text. */
  thumb?: boolean;
  /** One row's own spacing. */
  rowClassName?: string;
}

function Rows({
  rows = 5,
  lines = 2,
  thumb = false,
  rowClassName = "px-4 py-3.5 sm:px-7",
}: RowsProps) {
  return times(rows).map((row) => (
    <div
      key={row}
      className={cn(
        "flex items-center gap-4 border-t first:border-t-0",
        edgeClass,
        rowClassName,
      )}
    >
      {thumb ? <Bone className="h-14 w-12 shrink-0 rounded-lg" /> : null}
      <div className="grid min-w-0 flex-1 gap-2">
        <Bone className="h-4 w-44 max-w-full" />
        <Bone className="h-3 w-64 max-w-[80%]" />
        {lines === 3 ? <Bone className="h-3 w-28" /> : null}
      </div>
      <Bone className="h-5 w-16 shrink-0 rounded-full" />
    </div>
  ));
}

/** A list's rows, before the first ones or at its end while more load. */
export function RowsSkeleton({
  label,
  className,
  ...rows
}: RowsProps & { label: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={className}>
      <Rows {...rows} />
    </div>
  );
}

/** The next rows of a list, under its last one. */
export function MoreRowsSkeleton(props: RowsProps & { label: string }) {
  return (
    <RowsSkeleton rows={2} className={`border-t ${edgeClass}`} {...props} />
  );
}

/** Templates to choose from, inside a `@container`. */
export function ChoicesSkeleton({
  label,
  count = 4,
}: {
  label: string;
  count?: number;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className="grid gap-2 @lg:grid-cols-2"
    >
      {times(count).map((choice) => (
        <Bone key={choice} className="h-14 rounded-xl" />
      ))}
    </div>
  );
}

/** A form's fields. */
export function FieldsSkeleton({
  label,
  fields = 3,
}: {
  label: string;
  fields?: number;
}) {
  return (
    <div role="status" aria-label={label} className="grid gap-5">
      <Fields fields={fields} />
    </div>
  );
}

const Fields = ({ fields }: { fields: number }) =>
  times(fields).map((field) => (
    <div key={field} className="grid gap-2">
      <Bone className="h-3.5 w-28" />
      <Bone className="h-10 rounded-[10px]" />
    </div>
  ));

export function AutomationsSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading automations"
      className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3"
    >
      {times(6).map((automation) => (
        <div
          key={automation}
          className={cn(cardClass, "flex flex-col gap-4 p-5")}
        >
          <div className="flex items-start justify-between gap-3">
            <Bone className="size-10 rounded-xl" />
            <Bone className="h-6 w-11 rounded-full" />
          </div>
          <div className="grid flex-1 content-start gap-2.5">
            <Bone className="h-4 w-40" />
            <Bone className="h-3 w-full" />
            <Bone className="h-3 w-3/5" />
          </div>
          <div
            className={cn(
              "flex justify-between gap-3 border-t pt-3",
              edgeClass,
            )}
          >
            <Bone className="h-4 w-24" />
            <Bone className="h-4 w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}

const Figures = ({
  count,
  className,
}: {
  count: number;
  className: string;
}) => (
  <div className={cn("grid gap-4", className)}>
    {times(count).map((figure) => (
      <div key={figure} className="grid gap-2">
        <Bone className="h-3 w-14 max-w-full" />
        <Bone className="h-7 w-12" />
      </div>
    ))}
  </div>
);

/** "Where buyers come from": its sentence and the channels. */
export function SourcesSkeleton() {
  return (
    <div role="status" aria-label="Loading sources" className={cardClass}>
      <div className="grid gap-2 px-4 py-3 sm:px-7 sm:py-5">
        <Bone className="h-5 w-52 max-w-full" />
        <Bone className="h-3 w-72 max-w-full" />
      </div>
      <Rows rows={3} />
    </div>
  );
}

function Numbers() {
  return (
    <>
      <div className="grid gap-5 lg:grid-cols-2">
        {times(2).map((channel) => (
          <div key={channel} className={cn(cardClass, "p-4 sm:px-7 sm:py-5")}>
            <Bone className="h-6 w-28" />
            <div className="mt-4 grid gap-2.5">
              {times(4).map((bar) => (
                <Bone key={bar} className="h-13.5 rounded-xl" />
              ))}
            </div>
            <Figures count={4} className="mt-4 grid-cols-2 sm:grid-cols-4" />
          </div>
        ))}
      </div>
      <div className={cn(cardClass, "p-4 sm:px-7 sm:py-5")}>
        <Bone className="h-5 w-32" />
        <Bone className="mt-5 h-60 rounded-xl" />
      </div>
      <div className={cardClass}>
        <Rows rows={3} />
      </div>
    </>
  );
}

/** Marketing analytics under its heading. */
export function NumbersSkeleton() {
  return (
    <div role="status" aria-label="Loading numbers" className="grid gap-5">
      <Numbers />
    </div>
  );
}

function List({ results }: { results: boolean }) {
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 gap-2 overflow-hidden">
          {times(3).map((part) => (
            <Bone key={part} className="h-9 w-24 shrink-0 rounded-lg" />
          ))}
        </div>
        <Bone className="ml-auto h-10 w-44 rounded-lg" />
      </div>
      {results ? (
        <div className={cn(cardClass, "@container p-4 sm:px-7 sm:py-5")}>
          <div className="flex items-center justify-between gap-3">
            <Bone className="h-5 w-20" />
            <Bone className="h-10 w-36 rounded-lg" />
          </div>
          <Figures count={6} className="mt-4 grid-cols-3 @3xl:grid-cols-6" />
        </div>
      ) : null}
      <div className={cardClass}>
        <div className="flex gap-2 px-4 py-3 sm:px-7">
          <Bone className="h-11 min-w-0 flex-1 rounded-[10px]" />
          <Bone className="h-11 w-36 shrink-0 rounded-[10px] sm:w-44" />
        </div>
        <Rows lines={results ? 3 : 2} />
      </div>
    </>
  );
}

/** A part of a channel under the page's heading and tabs. */
export function ListSkeleton({ results = false }: { results?: boolean }) {
  return (
    <div role="status" aria-label="Loading" className="grid min-w-0 gap-5">
      <List results={results} />
    </div>
  );
}

const pageClass = "mx-auto grid w-full max-w-[1800px] gap-5";

/** One campaign, automation or template: its fields beside its preview. */
export function EditorSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className={pageClass}>
      <div className={cn("grid gap-3 border-b pb-4", edgeClass)}>
        <div className="flex min-h-11 items-center gap-2">
          <Bone className="size-9 shrink-0 rounded-lg" />
          <Bone className="h-7 w-56 max-w-[70%]" />
        </div>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <Bone className="h-5 w-48 max-w-1/2" />
          <Bone className="h-10 w-28 rounded-lg" />
        </div>
      </div>
      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.8fr)]">
        <div className={cn(cardClass, "grid gap-5 p-4 sm:p-5")}>
          <Bone className="h-5 w-40" />
          <Fields fields={4} />
        </div>
        <div className={cn(cardClass, "hidden p-4 xl:block")}>
          <Bone className="h-5 w-24" />
          <Bone className="mt-5 h-96 rounded-xl" />
        </div>
      </div>
    </div>
  );
}

const LIST_PATH =
  /^\/marketing(\/whatsapp)?(\/(templates|automations|leads|links))?\/?$/u;

/** The Marketing page by its address, while its own code loads. */
export function MarketingPageSkeleton() {
  const { pathname } = useLocation();
  const analytics = /^\/marketing\/analytics\/?$/u.test(pathname);
  const list = LIST_PATH.exec(pathname);
  if (!analytics && !list) return <EditorSkeleton label="Loading marketing" />;
  return (
    <div role="status" aria-label="Loading marketing" className={pageClass}>
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 border-b pb-4",
          list && "pt-2 sm:pt-0",
          edgeClass,
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {analytics ? <Bone className="size-9 shrink-0 rounded-lg" /> : null}
          <PageHeading
            id="marketing-page-title"
            title={analytics ? "Marketing analytics" : "Marketing"}
          />
        </div>
        <Bone
          className={
            analytics ? "h-10 w-64 rounded-lg" : "h-11.5 w-80 rounded-xl"
          }
        />
      </div>
      {analytics ? (
        <>
          <SourcesSkeleton />
          <Numbers />
        </>
      ) : (
        <List results={!list?.[2]} />
      )}
    </div>
  );
}
