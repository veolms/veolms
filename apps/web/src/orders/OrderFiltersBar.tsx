import { memo, useMemo } from "react";
import {
  ORDER_COUNTRY_UNKNOWN,
  type OrderCountryOption,
  type OrderCourseOption,
  type OrderFilterMode,
} from "@veolms/contracts";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { CountryFlag } from "../auth/CountryFlag";
import { useCouponsList } from "../services/coupons";
import { ListFilters, pickedControlClasses } from "../components/ListFilters";
import { CourseThumb } from "./CourseThumb";
import { DateRangeControl } from "./filters/DateRangeControl";
import {
  DEFAULT_DATE_RANGE,
  dateRangeText,
  type DateRangeKey,
} from "./ordersDateRange";
import {
  DEFAULT_STATUSES,
  STATUS_OPTIONS,
  countryDisplayName,
  countryFilterLabel,
  courseFilterLabel,
  couponFilterLabel,
  selectedCourseIds,
  statusFilterLabel,
  type CourseSelection,
  type OrdersFilterState,
  type StatusKey,
} from "./ordersFilterModel";
import { getStatusTone } from "./orderHelpers";
import {
  MultiSelectFilter,
  type MultiSelectGroup,
} from "../components/MultiSelectFilter";

export interface OrderFiltersBarProps {
  state: OrdersFilterState;
  courses: readonly OrderCourseOption[];
  coursesLoading: boolean;
  countries: readonly OrderCountryOption[];
  countriesLoading: boolean;
  searchText: string;
  onSearchChange: (text: string) => void;
  onStatusesChange: (keys: readonly StatusKey[], mode: OrderFilterMode) => void;
  onCoursesChange: (selection: CourseSelection, mode: OrderFilterMode) => void;
  onCouponsChange: (ids: readonly string[], mode: OrderFilterMode) => void;
  onCountriesChange: (codes: readonly string[], mode: OrderFilterMode) => void;
  onRangeChange: (range: Exclude<DateRangeKey, "custom">) => void;
  onCustomRange: (from: Date, to: Date) => void;
  onClearFilters: () => void;
  /** How many match; undefined while they load. */
  total?: number;
}

const STATUS_GROUPS: readonly MultiSelectGroup[] = [
  {
    id: "statuses",
    options: STATUS_OPTIONS.map((option) => ({
      id: option.key,
      label: option.label,
      leading: (
        <span
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${getStatusTone(option.statuses[0]).dot}`}
        />
      ),
    })),
  },
];

const triggerClass = (picked: boolean) =>
  `max-w-[16rem] max-[780px]:w-full max-[780px]:max-w-none ${picked ? pickedControlClasses : ""}`;

function countryLeadingIcon(code: string, width = 18, height = 13) {
  return code === ORDER_COUNTRY_UNKNOWN ? (
    <Globe
      size={width - 2}
      className="shrink-0 text-(--muted)"
      aria-hidden="true"
    />
  ) : (
    <CountryFlag code={code} width={width} height={height} />
  );
}

/** The Orders filters: status, course, coupon, country and date. */
export const OrderFiltersBar = memo(function OrderFiltersBar({
  state,
  courses,
  coursesLoading,
  countries,
  countriesLoading,
  searchText,
  onSearchChange,
  onStatusesChange,
  onCoursesChange,
  onCouponsChange,
  onCountriesChange,
  onRangeChange,
  onCustomRange,
  onClearFilters,
  total,
}: OrderFiltersBarProps) {
  const { data: couponsData, isLoading: couponsLoading } = useCouponsList({
    limit: 100,
    refetchInterval: false,
  });
  const coupons = useMemo(
    () => couponsData?.pages.flatMap((page) => page.items) ?? [],
    [couponsData],
  );
  const couponCodes = useMemo(
    () => new Map(coupons.map((coupon) => [coupon.id, coupon.code])),
    [coupons],
  );

  const courseGroups = useMemo<MultiSelectGroup[]>(() => {
    const option = (course: OrderCourseOption) => ({
      id: course.id,
      label: course.title,
      leading: (
        <CourseThumb title={course.title} url={course.thumbnailUrl} size="sm" />
      ),
    });
    return [
      {
        id: "paid",
        title: "Paid courses",
        options: courses.filter((course) => !course.isFree).map(option),
      },
      {
        id: "free",
        title: "Free courses",
        options: courses.filter((course) => course.isFree).map(option),
      },
    ].filter((group) => group.options.length > 0);
  }, [courses]);

  const paidIds = useMemo(
    () => selectedCourseIds("default", courses),
    [courses],
  );

  // Include any country codes from a shared URL even if no order currently
  // carries them, so they stay visible and toggleable inside the dropdown.
  const countryGroups = useMemo<MultiSelectGroup[]>(() => {
    const listedCodes = new Set(countries.map((item) => item.code));
    const missingFromUrl = state.countries.filter(
      (code) => !listedCodes.has(code),
    );
    const allCodes = [...countries.map((item) => item.code), ...missingFromUrl];
    if (allCodes.length === 0) return [];
    return [
      {
        id: "countries",
        options: allCodes.map((code) => {
          const name = countryDisplayName(code);
          return {
            id: code,
            label: name,
            searchText: `${name} ${code}`,
            leading: countryLeadingIcon(code),
          };
        }),
      },
    ];
  }, [countries, state.countries]);

  const statusLabel = statusFilterLabel(state.statuses, state.statusMode);
  const firstStatus = STATUS_OPTIONS.find(
    (option) => option.key === state.statuses[0],
  );
  const countryLabel = countryFilterLabel(state.countries, state.countryMode);
  const singleCountry =
    state.countries.length === 1 && state.countryMode === "include"
      ? state.countries[0]
      : undefined;

  const courseLabel = courseFilterLabel(
    state.courses,
    state.courseMode,
    courses,
  );
  const couponLabel = couponFilterLabel(
    state.coupons,
    state.couponMode,
    couponCodes,
  );
  const statusPicked =
    state.statusMode !== "include" ||
    state.statuses.join() !== DEFAULT_STATUSES.join();
  const coursePicked =
    state.courses !== "default" || state.courseMode !== "include";
  const couponPicked = state.coupons.length > 0;
  const countryPicked = state.countries.length > 0;
  const { range, customFrom, customTo } = state;

  return (
    <ListFilters
      search={{
        id: "orders-search-input",
        value: searchText,
        onChange: onSearchChange,
        placeholder: "Search by name, email or order ID",
        label: "Search by name, email or order ID",
        maxLength: 100,
      }}
      filters={[
        {
          id: "status",
          name: "Status",
          picked: statusPicked ? statusLabel : undefined,
          onClear: () => onStatusesChange(DEFAULT_STATUSES, "include"),
          control: (
            <MultiSelectFilter
              name="Status"
              noun="statuses"
              buttonLabel={`Status: ${statusLabel}`}
              buttonLeading={
                state.statuses.length === 1 &&
                state.statusMode === "include" &&
                firstStatus ? (
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${getStatusTone(firstStatus.statuses[0]).dot}`}
                  />
                ) : undefined
              }
              groups={STATUS_GROUPS}
              value={{ selected: state.statuses, mode: state.statusMode }}
              defaultValue={{ selected: DEFAULT_STATUSES, mode: "include" }}
              onChange={({ selected, mode }) =>
                onStatusesChange(selected as StatusKey[], mode)
              }
              triggerClassName={triggerClass(statusPicked)}
              contentClassName="w-[19rem]"
            />
          ),
        },
        {
          id: "course",
          name: "Course",
          picked: coursePicked ? courseLabel : undefined,
          onClear: () => onCoursesChange("default", "include"),
          control: (
            <MultiSelectFilter
              name="Course"
              noun="courses"
              buttonLabel={`Course: ${courseLabel}`}
              groups={courseGroups}
              isLoading={coursesLoading}
              emptyText="No courses yet."
              value={{
                selected: selectedCourseIds(state.courses, courses),
                mode: state.courseMode,
              }}
              defaultValue={{ selected: paidIds, mode: "include" }}
              onChange={({ selected, mode }) => {
                const allPaid =
                  mode === "include" &&
                  selected.length === paidIds.length &&
                  selected.every((id) => paidIds.includes(id));
                onCoursesChange(allPaid ? "default" : selected, mode);
              }}
              searchPlaceholder="Find a course"
              triggerClassName={triggerClass(coursePicked)}
              contentClassName="w-[24rem]"
            />
          ),
        },
        {
          id: "coupon",
          name: "Coupon",
          picked: couponPicked ? couponLabel : undefined,
          onClear: () => onCouponsChange([], "include"),
          control: (
            <MultiSelectFilter
              name="Coupon"
              noun="coupons"
              buttonLabel={couponPicked ? `Coupon: ${couponLabel}` : "Coupon"}
              groups={[
                {
                  id: "coupons",
                  options: coupons.map((coupon) => ({
                    id: coupon.id,
                    label: coupon.code,
                  })),
                },
              ]}
              isLoading={couponsLoading}
              emptyText="No coupons yet."
              value={{ selected: state.coupons, mode: state.couponMode }}
              defaultValue={{ selected: [], mode: "include" }}
              onChange={({ selected, mode }) => onCouponsChange(selected, mode)}
              searchPlaceholder="Find a coupon"
              triggerClassName={triggerClass(couponPicked)}
              contentClassName="w-[20rem]"
            />
          ),
        },
        {
          id: "country",
          name: "Country",
          picked: countryPicked ? countryLabel : undefined,
          onClear: () => onCountriesChange([], "include"),
          control: (
            <MultiSelectFilter
              name="Country"
              noun="countries"
              buttonLabel={
                countryPicked ? `Country: ${countryLabel}` : "Country"
              }
              buttonLeading={
                singleCountry
                  ? countryLeadingIcon(singleCountry, 16, 12)
                  : undefined
              }
              groups={countryGroups}
              isLoading={countriesLoading}
              emptyText="No countries recorded yet."
              value={{ selected: state.countries, mode: state.countryMode }}
              defaultValue={{ selected: [], mode: "include" }}
              onChange={({ selected, mode }) =>
                onCountriesChange(selected, mode)
              }
              searchPlaceholder="Find a country"
              triggerClassName={triggerClass(countryPicked)}
              contentClassName="w-[20rem]"
            />
          ),
        },
        {
          id: "date",
          name: "Date",
          picked:
            range === DEFAULT_DATE_RANGE
              ? undefined
              : dateRangeText(range, customFrom, customTo),
          onClear: () => onRangeChange(DEFAULT_DATE_RANGE),
          control: (
            <DateRangeControl
              range={range}
              customFrom={customFrom}
              customTo={customTo}
              onRangeChange={onRangeChange}
              onCustomRange={onCustomRange}
              triggerClassName={triggerClass(range !== DEFAULT_DATE_RANGE)}
            />
          ),
        },
      ]}
      onClearAll={onClearFilters}
      count={
        total === undefined
          ? undefined
          : `${total.toLocaleString("en-IN")} ${total === 1 ? "order" : "orders"}`
      }
    />
  );
});
