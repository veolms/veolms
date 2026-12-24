import type { MarketingPersonInput } from "@veolms/contracts";

/*
 * Reads a CSV or JSON file into a table, and guesses which of its columns are
 * the name, the email and the phone. The server checks the rows themselves.
 */

export interface PeopleTable {
  columns: string[];
  rows: string[][];
}

export type PersonField = keyof MarketingPersonInput;
/** The column of each field, or -1 when the file has none. */
export type ColumnMap = Record<PersonField, number>;

export const PERSON_FIELDS: readonly {
  field: PersonField;
  label: string;
  max: number;
}[] = [
  { field: "name", label: "Name", max: 200 },
  { field: "email", label: "Email", max: 320 },
  { field: "phone", label: "Phone", max: 60 },
];

/** Splits comma, semicolon or tab separated text, with "quoted" values. */
export function parseDelimited(text: string): string[][] {
  const firstLine = text.slice(0, text.search(/[\r\n]|$/u));
  const delimiter = [",", ";", "\t"].reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length
      ? candidate
      : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  const endRow = () => {
    row.push(value.trim());
    if (row.some(Boolean)) rows.push(row);
    row = [];
    value = "";
  };
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      if (character !== '"') value += character;
      else if (text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else quoted = false;
    } else if (character === '"' && !value.trim()) {
      quoted = true;
      value = "";
    } else if (character === delimiter) {
      row.push(value.trim());
      value = "";
    } else if (character === "\n" || character === "\r") endRow();
    else value += character;
  }
  endRow();
  return rows;
}

const looksLikeEmail = (value: string) => /^\S+@\S+\.\S+$/u.test(value);
const looksLikePhone = (value: string) =>
  /^[\d\s()+.-]+$/u.test(value) && value.replace(/\D/gu, "").length >= 7;

function tableOfRows(rows: string[][]): PeopleTable {
  const [first = [], ...rest] = rows;
  const width = Math.max(0, ...rows.map((row) => row.length));
  const isData = first.some(
    (value) => looksLikeEmail(value) || looksLikePhone(value),
  );
  return {
    columns: Array.from({ length: width }, (_, index) =>
      isData ? `Column ${index + 1}` : first[index] || `Column ${index + 1}`,
    ),
    rows: isData ? rows : rest,
  };
}

const textOf = (value: unknown): string =>
  typeof value === "string"
    ? value.trim()
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

/** A list of people, or an object holding one (`{ "people": [...] }`). */
function tableOfJson(text: string): PeopleTable | null {
  const parsed: unknown = JSON.parse(text);
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? Object.values(parsed).find(Array.isArray)
      : null;
  if (!list) return null;
  if (list.every(Array.isArray)) {
    return tableOfRows(list.map((row: unknown[]) => row.map(textOf)));
  }
  const people = list.filter(
    (item): item is Record<string, unknown> =>
      item !== null && typeof item === "object" && !Array.isArray(item),
  );
  const columns = [...new Set(people.flatMap(Object.keys))];
  return {
    columns,
    rows: people.map((person) =>
      columns.map((column) => textOf(person[column])),
    ),
  };
}

/** Spreadsheets also save as UTF-16, which starts with its own mark. */
function decode(bytes: Uint8Array): string {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/** Null when there is nothing in it that could be people. */
export function readPeopleFile(
  name: string,
  bytes: Uint8Array,
): (PeopleTable & { source: "csv" | "json" }) | null {
  const text = decode(bytes).trim();
  const isJson = /\.json$/iu.test(name) || /^[[{]/u.test(text);
  let table: PeopleTable | null;
  try {
    table = isJson ? tableOfJson(text) : tableOfRows(parseDelimited(text));
  } catch {
    return null;
  }
  if (!table?.rows.length) return null;
  return { ...withFullName(table), source: isJson ? "json" : "csv" };
}

const wordsOf = (column: string) =>
  column
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z]+/gu, " ")
    .trim();
const columnNamed = ({ columns }: PeopleTable, pattern: RegExp) =>
  columns.findIndex((column) => pattern.test(wordsOf(column)));

const FULL_NAME = "Full name";

/** "First name" and "Last name" become one column. */
function withFullName(table: PeopleTable): PeopleTable {
  const first = columnNamed(table, /^(first|given) name$|^first$/u);
  const last = columnNamed(table, /^(last|family) name$|^(surname|last)$/u);
  if (first < 0 || last < 0) return table;
  return {
    columns: [...table.columns, FULL_NAME],
    rows: table.rows.map((row) => [
      ...table.columns.map((_, index) => row[index] ?? ""),
      `${row[first] ?? ""} ${row[last] ?? ""}`.trim(),
    ]),
  };
}

export function guessColumns(table: PeopleTable): ColumnMap {
  const byContent = (test: (value: string) => boolean) => {
    const sample = table.rows.slice(0, 20);
    return table.columns.findIndex((_, index) => {
      const values = sample.map((row) => row[index] ?? "").filter(Boolean);
      return (
        values.length > 0 && values.filter(test).length * 2 > values.length
      );
    });
  };
  const email = columnNamed(table, /\be ?mail\b/u);
  const phone = columnNamed(
    table,
    /\b(phone|mobile|whats ?app|cell|contact)\b/u,
  );
  const map = {
    email: email < 0 ? byContent(looksLikeEmail) : email,
    phone: phone < 0 ? byContent(looksLikePhone) : phone,
  };
  const full = table.columns.lastIndexOf(FULL_NAME);
  const named = full < 0 ? columnNamed(table, /\bname\b/u) : full;
  return {
    ...map,
    name:
      named < 0
        ? table.columns.findIndex(
            (column, index) =>
              /^Column \d+$/u.test(column) &&
              index !== map.email &&
              index !== map.phone,
          )
        : named,
  };
}

export function peopleFrom(
  table: PeopleTable,
  map: ColumnMap,
): MarketingPersonInput[] {
  return table.rows.map(
    (row) =>
      Object.fromEntries(
        PERSON_FIELDS.map(({ field, max }) => [
          field,
          (row[map[field]] ?? "").slice(0, max),
        ]),
      ) as unknown as MarketingPersonInput,
  );
}
