import { memo, useMemo } from "react";
import type { AdminOrder, OrderCourseOption } from "@veolms/contracts";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretLineLeftIcon as CaretLineLeft } from "@phosphor-icons/react/CaretLineLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { ElevatedCard } from "../components/ElevatedCard";
import { OctopusIllustration } from "../components/OctopusIllustration";
import { formatNumber } from "./orderHelpers";
import {
  OrderListCard,
  OrderTableRow,
  SkeletonListCard,
  SkeletonTableRow,
} from "./OrdersTableRows";
import { RowsPerPageControl } from "./RowsPerPageControl";

/** Cap skeleton rows so large page sizes keep loading fast and bounded. */
const MAX_SKELETON_ROWS = 12;

export interface OrdersTableProps {
  orders: readonly AdminOrder[];
  courses: readonly OrderCourseOption[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  isLoading: boolean;
  isFetching: boolean;
  freeOnly: boolean;
  selectedOrderId: string | null;
  onSelectOrder: (orderId: string) => void;
  exportUrl: string;
  onResetFilters: () => void;
  loadError: "forbidden" | "rate_limited" | "failed" | null;
  onRetry: () => void;
}

const headCell =
  "px-3 py-3 text-left text-[0.6875rem] font-bold tracking-wider text-(--muted) uppercase";

/**
 * A page of the orders the filters select: a table where there is room for
 * one, a list of cards where there is not (a phone, or the list beside an
 * open order). Configurable rows per page, with the range shown, Export CSV,
 * and pagination controls at the foot.
 */
export const OrdersTable = memo(function OrdersTable(props: OrdersTableProps) {
  const {
    orders,
    courses,
    total,
    page,
    pageCount,
    pageSize,
    onPageChange,
    onPageSizeChange,
    isLoading,
    isFetching,
    freeOnly,
    selectedOrderId,
    onSelectOrder,
    exportUrl,
    onResetFilters,
    loadError,
    onRetry,
  } = props;
  const courseLookup = useMemo(
    () => new Map(courses.map((course) => [course.id, course])),
    [courses],
  );
  const skeletonRows = useMemo(
    () =>
      Array.from(
        { length: Math.max(1, Math.min(pageSize, MAX_SKELETON_ROWS)) },
        (_, row) => row,
      ),
    [pageSize],
  );

  if (loadError) {
    return (
      <ElevatedCard as="div" role="alert" className="p-8 text-center sm:p-12">
        <WarningCircle
          size={32}
          weight="duotone"
          className="mx-auto mb-3 text-rose-500"
          aria-hidden="true"
        />
        <h2 className="m-0 text-base font-bold text-(--text)">
          {loadError === "forbidden"
            ? "You don't have access to orders."
            : loadError === "rate_limited"
              ? "Too many requests right now."
              : "Orders could not be loaded."}
        </h2>
        {loadError === "rate_limited" && (
          <p className="m-0 mt-1 text-sm text-(--text-secondary)">
            Please wait a few seconds, then try again.
          </p>
        )}
        {loadError !== "forbidden" && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-(--accent) px-4 text-sm font-semibold text-(--on-accent) hover:opacity-90"
          >
            <ArrowCounterClockwise size={15} aria-hidden="true" />
            Try again
          </button>
        )}
      </ElevatedCard>
    );
  }

  // Rows still on their way are drawn as rows, never as "nothing found".
  const showSkeleton = isLoading || (isFetching && orders.length === 0);

  if (!showSkeleton && orders.length === 0) {
    return (
      <ElevatedCard
        as="div"
        role="status"
        className="grid min-h-[26rem] place-items-center p-8 text-center sm:p-12"
      >
        <div>
          <OctopusIllustration
            kind="not-found"
            className="mx-auto mb-4 h-28 w-auto sm:h-32"
          />
          <h2 className="m-0 text-base font-bold text-(--text)">
            Nothing matches these filters
          </h2>
          <p className="m-0 mt-1 text-sm text-(--muted)">
            Try a longer date range or fewer filters.
          </p>
          <button
            type="button"
            onClick={onResetFilters}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl border border-(--border) px-4 text-sm font-semibold text-(--text) hover:bg-(--hover)"
          >
            <ArrowCounterClockwise size={15} aria-hidden="true" />
            Reset filters
          </button>
        </div>
      </ElevatedCard>
    );
  }

  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, first + orders.length - 1);
  const rowProps = (order: AdminOrder) => ({
    order,
    courses: courseLookup,
    selected: order.id === selectedOrderId,
    freeOnly,
    onOpen: onSelectOrder,
  });

  return (
    <ElevatedCard
      as="section"
      aria-label="Orders"
      className="@container overflow-hidden p-0"
    >
      <div
        aria-busy={showSkeleton || isFetching || undefined}
        aria-label={showSkeleton ? "Loading orders" : undefined}
        className={
          isFetching && !showSkeleton ? "opacity-70 transition-opacity" : ""
        }
      >
        {
          <>
            <table className="hidden w-full table-fixed border-collapse @3xl:table">
              {/* Widths sit on the header cells, not a <colgroup>: a
                  <col> is matched by position, so one left out for a
                  column hidden at some widths shifts every later width. */}
              <thead>
                <tr>
                  <th scope="col" className={`${headCell} w-[26%] pl-4`}>
                    Learner
                  </th>
                  <th scope="col" className={headCell}>
                    Course
                  </th>
                  {!freeOnly && (
                    <th scope="col" className={`${headCell} w-[10.5rem]`}>
                      Amount
                    </th>
                  )}
                  {!freeOnly && (
                    <th
                      scope="col"
                      className={`${headCell} hidden w-[6.5rem] @5xl:table-cell`}
                    >
                      Method
                    </th>
                  )}
                  <th scope="col" className={`${headCell} w-[7.5rem]`}>
                    {freeOnly ? "Enrolled" : "Date"}
                  </th>
                  <th scope="col" className={`${headCell} w-[11rem]`}>
                    Status
                  </th>
                  <th scope="col" className="w-10">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {showSkeleton
                  ? skeletonRows.map((row) => (
                      <SkeletonTableRow key={row} freeOnly={freeOnly} />
                    ))
                  : orders.map((order) => (
                      <OrderTableRow key={order.id} {...rowProps(order)} />
                    ))}
              </tbody>
            </table>
            <ul className="m-0 list-none divide-y divide-(--border) p-0 @3xl:hidden">
              {showSkeleton
                ? skeletonRows.map((row) => <SkeletonListCard key={row} />)
                : orders.map((order) => (
                    <OrderListCard key={order.id} {...rowProps(order)} />
                  ))}
            </ul>
          </>
        }
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-(--border) px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <p
            className="m-0 text-sm text-(--muted) tabular-nums"
            aria-live="polite"
          >
            {showSkeleton
              ? "Loading orders…"
              : `${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(total)} ${total === 1 ? "order" : "orders"}`}
          </p>
          <a
            href={exportUrl}
            download
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-(--accent) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
          >
            <DownloadSimple size={15} weight="bold" aria-hidden="true" />
            Export CSV
          </a>
        </div>

        <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 @3xl:ml-auto @3xl:w-auto @3xl:justify-end">
          <RowsPerPageControl
            value={pageSize}
            disabled={showSkeleton}
            onChange={onPageSizeChange}
          />
          <nav aria-label="Pages" className="flex items-center gap-1.5">
            <span className="mr-1 text-sm whitespace-nowrap text-(--muted) tabular-nums">
              Page {formatNumber(page)} of {formatNumber(pageCount)}
            </span>
            <button
              type="button"
              aria-label="First page"
              title="First page"
              disabled={page <= 1 || showSkeleton}
              onClick={() => onPageChange(1)}
              className="grid size-9 place-items-center rounded-lg border border-(--border) text-(--text) hover:bg-(--hover) disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              <CaretLineLeft size={14} weight="bold" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Previous page"
              title="Previous page"
              disabled={page <= 1 || showSkeleton}
              onClick={() => onPageChange(page - 1)}
              className="grid size-9 place-items-center rounded-lg border border-(--border) text-(--text) hover:bg-(--hover) disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              <CaretLeft size={14} weight="bold" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next page"
              title="Next page"
              disabled={page >= pageCount || showSkeleton}
              onClick={() => onPageChange(page + 1)}
              className="grid size-9 place-items-center rounded-lg border border-(--border) text-(--text) hover:bg-(--hover) disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              <CaretRight size={14} weight="bold" aria-hidden="true" />
            </button>
          </nav>
        </div>
      </footer>
    </ElevatedCard>
  );
});
