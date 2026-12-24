import {
  MARKETING_LIST_PEOPLE_MAX,
  type MarketingList,
  type MarketingPersonInput,
} from "@veolms/contracts";
import { UploadSimpleIcon as Upload } from "@phosphor-icons/react/UploadSimple";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  CountryCodeSelect,
  getDefaultCountry,
} from "../../auth/CountryCodeSelect";
import { Checkbox } from "../../components/Checkbox";
import { FilterChips } from "../../components/FilterChips";
import { useDebounce } from "../../hooks/useDebounce";
import { getApiError } from "../../lib/api-error";
import { useDeviceDraft } from "../../lib/autosync";
import { cn } from "../../lib/utils";
import {
  useAddPeopleToList,
  useCheckPeople,
  useCreatePeopleList,
} from "../../services/marketing";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { ThemedSelect } from "../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../workshops/workshopHelpers";
import { formatCount } from "../marketingHelpers";
import { FieldLabel, RestoredNotice } from "../marketingUi";
import { CheckedPeople } from "./CheckedPeople";
import {
  PERSON_FIELDS,
  guessColumns,
  peopleFrom,
  readPeopleFile,
  type ColumnMap,
  type PeopleTable,
} from "./parsePeople";

const FILE_MAX_BYTES = 5 * 1024 * 1024;
const NOBODY: MarketingPersonInput = { name: "", email: "", phone: "" };
const isTyped = (person: MarketingPersonInput) =>
  Boolean(person.name || person.email || person.phone);

type Source = "file" | "manual";
interface ReadFile {
  name: string;
  source: "csv" | "json";
  table: PeopleTable;
  map: ColumnMap;
}

/** What is kept on the device. Never the "they agreed" tick. */
const NOTHING_TYPED = {
  source: "file" as Source,
  typed: [NOBODY],
  name: "",
  country: getDefaultCountry(),
};
type Typed = typeof NOTHING_TYPED;

const isTypedForm = (kept: Typed) =>
  (kept?.source === "file" || kept?.source === "manual") &&
  Array.isArray(kept.typed) &&
  kept.typed.length > 0 &&
  kept.typed.every((person) =>
    PERSON_FIELDS.every(({ field }) => typeof person?.[field] === "string"),
  ) &&
  typeof kept.name === "string" &&
  typeof kept.country?.id === "string" &&
  typeof kept.country.dialCode === "string";

const isReadFile = (kept: ReadFile | null) =>
  typeof kept?.name === "string" &&
  Array.isArray(kept.table?.columns) &&
  Array.isArray(kept.table.rows) &&
  kept.table.rows.every(Array.isArray) &&
  PERSON_FIELDS.every(({ field }) => typeof kept.map?.[field] === "number");

const SAMPLE = `data:text/csv;charset=utf-8,${encodeURIComponent(
  "Name,Email,Phone\r\nAsha Rao,asha@example.com,+91 98765 43210\r\n",
)}`;

function FileDrop({ onFile }: { onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className="grid gap-2">
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const file = event.dataTransfer.files[0];
          if (file) onFile(file);
        }}
        className={cn(
          "grid min-h-36 cursor-pointer place-content-center justify-items-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition-colors focus-visible:outline-2 focus-visible:outline-(--accent)",
          over
            ? "border-(--accent) bg-(--accent)/8"
            : "border-[color-mix(in_srgb,var(--text)_22%,transparent)] bg-transparent hover:border-(--accent)/60",
        )}
      >
        <Upload size={22} className="text-(--accent)" />
        <span className="text-sm font-semibold text-(--text)">
          Choose a CSV or JSON file
        </span>
        <span className="text-xs text-(--muted)">
          With a name, an email or a phone. Up to{" "}
          {formatCount(MARKETING_LIST_PEOPLE_MAX)} people.
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,.json,.txt,.tsv,text/csv,application/json"
        aria-label="People file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      <a
        href={SAMPLE}
        download="people.csv"
        className="w-fit text-[13px] font-semibold text-(--accent) no-underline hover:underline"
      >
        Download a sample
      </a>
    </div>
  );
}

function ColumnChoices({
  file,
  onChange,
  onOtherFile,
}: {
  file: ReadFile;
  onChange: (map: ColumnMap) => void;
  onOtherFile: () => void;
}) {
  return (
    <div className="grid gap-3">
      <p className="m-0 flex min-w-0 items-center justify-between gap-3 text-[13px] text-(--text)">
        <span className="min-w-0 truncate font-semibold">{file.name}</span>
        <button
          type="button"
          onClick={onOtherFile}
          className="shrink-0 cursor-pointer border-none bg-transparent p-0 text-[13px] font-semibold text-(--accent) hover:underline"
        >
          Change file
        </button>
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        {PERSON_FIELDS.map(({ field, label }) => (
          <div key={field} className="min-w-0">
            <FieldLabel htmlFor={`people-column-${field}`}>{label}</FieldLabel>
            <div className={`${fieldClass} flex w-full items-center`}>
              <ThemedSelect
                id={`people-column-${field}`}
                value={String(file.map[field])}
                onValueChange={(next) =>
                  onChange({ ...file.map, [field]: Number(next) })
                }
                options={[
                  ["-1", "Not in the file"],
                  ...file.table.columns.map(
                    (column, index) => [String(index), column] as const,
                  ),
                ]}
                ariaLabel={`${label} column`}
                triggerClassName={selectTriggerClass}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TypedPeople({
  people,
  onChange,
}: {
  people: MarketingPersonInput[];
  onChange: (people: MarketingPersonInput[]) => void;
}) {
  return (
    <div className="grid gap-2.5">
      {people.map((person, index) => (
        <div
          // The rows have no ids and never change places.
          key={index}
          className="grid grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-2 sm:grid-cols-[repeat(3,minmax(0,1fr))_2.5rem]"
        >
          {PERSON_FIELDS.map(({ field, label, max }) => (
            <input
              key={field}
              type={
                field === "email" ? "email" : field === "phone" ? "tel" : "text"
              }
              value={person[field]}
              maxLength={max}
              placeholder={label}
              aria-label={`${label} of person ${index + 1}`}
              autoComplete="off"
              onChange={(event) =>
                onChange(
                  people.map((other, at) =>
                    at === index
                      ? { ...other, [field]: event.target.value }
                      : other,
                  ),
                )
              }
              className={cn(fieldClass, "col-start-1 w-full sm:col-start-auto")}
            />
          ))}
          <button
            type="button"
            disabled={people.length === 1}
            onClick={() => onChange(people.filter((_, at) => at !== index))}
            aria-label={`Remove person ${index + 1}`}
            className="col-start-2 row-start-1 grid size-10 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) disabled:invisible sm:col-start-auto"
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...people, NOBODY])}
        className="min-h-9 w-fit cursor-pointer border-none bg-transparent p-0 text-[13px] font-semibold text-(--accent) hover:underline"
      >
        + Add another
      </button>
    </div>
  );
}

/**
 * People from outside: from a CSV or JSON file, or typed in. Each one is
 * checked and shown before anything is saved. They go to a new list, or to
 * `list`.
 */
export function AddPeopleDialog({
  list,
  onClose,
  onSaved,
}: {
  list?: MarketingList;
  onClose: () => void;
  onSaved: (list: MarketingList) => void;
}) {
  // Kept on this device until saved, so closing this loses nothing.
  const keyOf = (scope: string) => ({
    entity: "add-people",
    entityId: list?.id ?? "new",
    scope,
  });
  const form = useDeviceDraft<Typed>({
    key: keyOf("form"),
    initialValue: NOTHING_TYPED,
    accept: isTypedForm,
  });
  // Apart from the rest: typing a name doesn't rewrite a large file.
  const readFile = useDeviceDraft<ReadFile | null>({
    key: keyOf("file"),
    initialValue: null,
    accept: isReadFile,
  });
  const { source, typed, name, country } = form.value;
  const file = readFile.value;
  const patch = (changes: Partial<Typed>) =>
    form.setValue((current) => ({ ...current, ...changes }));
  const [agreed, setAgreed] = useState(false);
  const [problem, setProblem] = useState("");
  const create = useCreatePeopleList();
  const add = useAddPeopleToList();
  const { mutate: check, reset: forget, ...checked } = useCheckPeople();

  const settled = useDebounce(typed, 400);
  const people = useMemo(
    () =>
      source === "manual"
        ? settled.filter(isTyped)
        : file
          ? peopleFrom(file.table, file.map)
          : [],
    [source, settled, file],
  );
  const dialCode = country.dialCode.slice(1);
  const tooMany = people.length > MARKETING_LIST_PEOPLE_MAX;
  useEffect(() => {
    if (people.length && !tooMany) check({ people, dialCode });
    else forget();
  }, [people, tooMany, dialCode, check, forget]);

  async function read(chosen: File) {
    setProblem("");
    if (chosen.size > FILE_MAX_BYTES) {
      setProblem("The file is larger than 5 MB. Split it in two.");
      return;
    }
    const table = readPeopleFile(
      chosen.name,
      new Uint8Array(await chosen.arrayBuffer()),
    );
    if (!table) {
      setProblem("No people were found in this file. Use a CSV or JSON file.");
      return;
    }
    readFile.setValue({
      name: chosen.name,
      source: table.source,
      table,
      map: guessColumns(table),
    });
    form.setValue((current) => ({
      ...current,
      name: current.name || chosen.name.replace(/\.\w+$/u, "").slice(0, 80),
    }));
  }

  async function save() {
    setProblem("");
    const body = { people, dialCode, agreed: true as const };
    try {
      const saved = list
        ? await add.mutateAsync({ id: list.id, body })
        : await create.mutateAsync({
            ...body,
            name: name.trim(),
            source: source === "manual" ? "manual" : (file?.source ?? "csv"),
          });
      form.forget();
      readFile.forget();
      onSaved(saved);
    } catch (error) {
      setProblem(getApiError(error).message);
    }
  }

  const ready = checked.data?.ready ?? 0;
  const settling = source === "manual" && settled !== typed;
  const error =
    problem ||
    (tooMany
      ? `That is ${formatCount(people.length)} people. Add up to ${formatCount(MARKETING_LIST_PEOPLE_MAX)} at a time.`
      : checked.error
        ? getApiError(checked.error).message
        : "");
  return (
    <ConfirmActionModal
      id="add-people"
      size="wide"
      isOpen
      isPending={create.isPending || add.isPending}
      confirmDisabled={
        !ready ||
        !agreed ||
        settling ||
        checked.isPending ||
        !(list || name.trim())
      }
      onClose={onClose}
      onConfirm={() => void save()}
      icon={UserPlus}
      title={list ? `Add people to ${list.name}` : "Add people"}
      description="People who aren’t your students yet."
      cancelLabel="Cancel"
      confirmLabel={ready ? `Add ${formatCount(ready)}` : "Add"}
      pendingLabel="Adding…"
    >
      {form.restored || readFile.restored ? (
        <RestoredNotice
          onStartOver={() => {
            form.startOver();
            readFile.startOver();
            setAgreed(false);
            setProblem("");
          }}
        />
      ) : null}
      <FilterChips<Source>
        ariaLabel="Where from"
        value={source}
        onChange={(next) => patch({ source: next })}
        items={[
          { id: "file", label: "From a file" },
          { id: "manual", label: "Type them in" },
        ]}
      />
      {source === "manual" ? (
        <TypedPeople
          people={typed}
          onChange={(next) => patch({ typed: next })}
        />
      ) : file ? (
        <ColumnChoices
          file={file}
          onChange={(map) => readFile.setValue({ ...file, map })}
          onOtherFile={() => readFile.setValue(null)}
        />
      ) : (
        <FileDrop onFile={(chosen) => void read(chosen)} />
      )}
      {error ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          {error}
        </p>
      ) : null}

      {people.length && !tooMany ? (
        <>
          <CheckedPeople
            people={people}
            check={checked.data}
            isChecking={checked.isPending}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            {list ? null : (
              <div className="min-w-0">
                <FieldLabel htmlFor="people-list-name">List name</FieldLabel>
                <input
                  id="people-list-name"
                  value={name}
                  maxLength={80}
                  placeholder="Webinar guests"
                  onChange={(event) => patch({ name: event.target.value })}
                  className={`${fieldClass} w-full`}
                />
              </div>
            )}
            {people.some((person) => person.phone) ? (
              <div className="min-w-0">
                <FieldLabel htmlFor="people-country">
                  Country of numbers without a code
                </FieldLabel>
                <div className={`${fieldClass} flex w-full items-center`}>
                  <CountryCodeSelect
                    id="people-country"
                    value={country.id}
                    onCountryChange={(next) => patch({ country: next })}
                    triggerClassName={selectTriggerClass}
                  />
                </div>
              </div>
            ) : null}
          </div>
          <Checkbox
            checked={agreed}
            onCheckedChange={setAgreed}
            label="These people agreed to get messages from us"
            className="-ml-2.5 w-fit"
          />
        </>
      ) : null}
    </ConfirmActionModal>
  );
}
