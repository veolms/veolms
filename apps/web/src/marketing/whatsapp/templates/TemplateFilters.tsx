import {
  WHATSAPP_TEMPLATE_CATEGORIES,
  WHATSAPP_TEMPLATE_STATUSES,
} from "@veolms/contracts";
import { FunnelSimpleIcon as Funnel } from "@phosphor-icons/react/FunnelSimple";
import { MagnifyingGlassIcon as Search } from "@phosphor-icons/react/MagnifyingGlass";
import { useEffect, useState } from "react";

import { Button } from "../../../components/Button";
import {
  FilterBar,
  filterButtonSizeClasses,
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../../components/FilterBar";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "../../../components/ui/drawer";
import { useDebounce } from "../../../hooks/useDebounce";
import { cn } from "../../../lib/utils";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  CATEGORY_LABELS,
  LANGUAGE_OPTIONS,
  TEMPLATE_FILTER_WORDS,
} from "../whatsappHelpers";

export type TemplateFilterKey = "q" | "category" | "language" | "status";

export interface TemplateFiltersProps {
  values: Record<TemplateFilterKey, string>;
  onChange: (changes: Partial<Record<TemplateFilterKey, string>>) => void;
}

const SELECTS = [
  {
    key: "category",
    label: "Category",
    options: [
      ["", "All categories"],
      ...WHATSAPP_TEMPLATE_CATEGORIES.map(
        (value) => [value, CATEGORY_LABELS[value]] as const,
      ),
    ],
  },
  {
    key: "language",
    label: "Language",
    options: [["", "All languages"], ...LANGUAGE_OPTIONS],
  },
  {
    key: "status",
    label: "Status",
    options: [
      ["", "All statuses"],
      ...WHATSAPP_TEMPLATE_STATUSES.map(
        (value) => [value, TEMPLATE_FILTER_WORDS[value]] as const,
      ),
      ["deleted", TEMPLATE_FILTER_WORDS.deleted],
    ],
  },
] as const;

function Selects({
  values,
  onChange,
  className,
}: TemplateFiltersProps & { className: string }) {
  return SELECTS.map((select) => (
    <div key={select.key} className={cn(filterControlClasses, className)}>
      <ThemedSelect
        value={values[select.key]}
        onValueChange={(value) => onChange({ [select.key]: value })}
        options={select.options}
        searchable={select.key === "language"}
        searchPlaceholder="Search languages"
        ariaLabel={select.label}
        triggerClassName={`${filterSelectTriggerClasses} w-full`}
      />
    </div>
  ));
}

/** Search, category, language and status. On a phone the selects are a sheet. */
export function TemplateFilters(props: TemplateFiltersProps) {
  const { values, onChange } = props;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState(values.q);
  const debounced = useDebounce(search, 300);
  const applied = SELECTS.filter((select) => values[select.key]).length;

  useEffect(() => {
    if (debounced !== values.q) onChange({ q: debounced });
    // Only typing moves the address; a cleared address is handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  useEffect(() => {
    if (!values.q) setSearch("");
  }, [values.q]);

  return (
    <FilterBar className="px-4 py-3 sm:px-7">
      <div className="flex min-w-0 gap-2">
        <label className={cn(filterControlClasses, "min-w-0 flex-1 gap-2")}>
          <Search size={16} aria-hidden="true" className="text-(--muted)" />
          <input
            type="search"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search templates"
            aria-label="Search templates"
            className="w-full min-w-0 border-none bg-transparent text-sm text-(--text) outline-none placeholder:text-(--muted)"
          />
        </label>
        <Selects {...props} className="hidden w-44 shrink-0 lg:flex" />
        <Button
          variant="quiet"
          className={cn(filterButtonSizeClasses, "lg:hidden")}
          onClick={() => setOpen(true)}
        >
          <Funnel size={16} />
          Filters{applied ? ` (${applied})` : ""}
        </Button>
      </div>
      <Drawer open={open} onOpenChange={setOpen} showSwipeHandle>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>Filters</DrawerTitle>
          </DrawerHeader>
          <div className="grid gap-3 p-4 pb-[max(1rem,var(--app-inset-bottom))]">
            <Selects {...props} className="w-full" />
            <Button onClick={() => setOpen(false)}>Show templates</Button>
          </div>
        </DrawerContent>
      </Drawer>
    </FilterBar>
  );
}
