import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import {
  WORKSHOP_IMPORT_MAX_ROWS,
  type CheckWorkshopImportResponse,
  type ImportWorkshopRegistrantsResponse,
} from "@veolms/contracts";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FileCsvIcon as FileCsv } from "@phosphor-icons/react/FileCsv";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { Button } from "../components/Button";
import { getApiError } from "../lib/api-error";
import {
  useCheckWorkshopImport,
  useImportWorkshopRegistrants,
} from "../services/workshops";

const REASON_LABEL: Record<
  ImportWorkshopRegistrantsResponse["skipped"][number]["reason"],
  string
> = {
  invalid_email: "not a valid email",
  no_account: "no account",
  deleted_account: "a deleted account",
  duplicate: "repeated in the file",
};

/** What a file to import looks like: shown, and offered as a download. */
const SAMPLE_ROWS: readonly (readonly [string, string])[] = [
  ["email", "name"],
  ["asha.rao@example.com", "Asha Rao"],
  ["vikram.s@example.com", "Vikram Singh"],
  ["meera@example.com", ""],
];
const SAMPLE_CSV =
  SAMPLE_ROWS.map((row) => row.join(",")).join("\r\n") + "\r\n";
const SAMPLE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE_CSV)}`;

/** Splits one CSV line, honouring double quotes. */
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === "," || char === ";" || char === "\t") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

/** A person in the file, with the row a spreadsheet shows them on. */
interface FileRow {
  email: string;
  name?: string;
  line: number;
}

/**
 * Reads email and name columns from a spreadsheet export. A header row is
 * used when it names an "email" column (and a "name" one); otherwise the
 * first cell holding an @ is the email and the cell after it the name.
 */
export function parseAttendeeCsv(text: string): FileRow[] {
  // shortcut: a quoted cell that runs over two lines counts as two rows; a
  // real CSV reader if lists ever carry such cells.
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((content, index) => ({
      cells: splitCsvLine(content),
      line: index + 1,
    }))
    // Empty rows, a spreadsheet's ",,," too, still count in the numbering.
    .filter(({ cells }) => cells.some(Boolean));
  if (lines.length === 0) return [];
  const header = lines[0]!.cells.map((cell) => cell.toLowerCase());
  const emailColumn = header.findIndex((cell) =>
    /^(e-?mail|email address)$/.test(cell),
  );
  const nameColumn = header.findIndex((cell) =>
    /^(name|full name|display name)$/.test(cell),
  );
  const rows = emailColumn >= 0 ? lines.slice(1) : lines;
  return rows.map(({ cells, line }) => {
    if (emailColumn >= 0) {
      const name = nameColumn >= 0 ? cells[nameColumn] : undefined;
      return {
        email: cells[emailColumn] ?? "",
        line,
        ...(name ? { name } : {}),
      };
    }
    const at = cells.findIndex((cell) => cell.includes("@"));
    const email = at >= 0 ? cells[at]! : (cells[0] ?? "");
    const name = at >= 0 ? cells[at + 1] : undefined;
    return { email, line, ...(name ? { name } : {}) };
  });
}

type CheckedRow = CheckWorkshopImportResponse["rows"][number];

const OUTCOME_LABEL: Record<CheckedRow["outcome"], string> = {
  new: "New",
  has_account: "Has an account",
  already_in: "Already in",
  invalid_email: "Left out",
  duplicate: "Left out",
  deleted_account: "Left out",
  no_account: "Left out",
};

/** Why a row can't be used; null for one that can. */
function leftOutReason(
  row: CheckedRow,
  fileRows: readonly FileRow[],
): string | null {
  switch (row.outcome) {
    case "invalid_email":
      return row.email.trim() ? `${row.email} is not a full email` : "no email";
    case "duplicate":
      return `same email as row ${fileRows[row.sameAs! - 1]!.line}`;
    case "deleted_account":
      return `${row.email} belongs to a deleted account`;
    case "no_account":
      return `${row.email} has no account`;
    default:
      return null;
  }
}

const FIRST_ROWS = 3;
/** Wrong rows named under their count; the full list has the rest. */
const FIRST_REASONS = 5;
const RULE = "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

/** The counts and names of a checked file. */
function CheckedList({
  rows,
  fileRows,
}: {
  rows: readonly CheckedRow[];
  fileRows: readonly FileRow[];
}) {
  const [showAll, setShowAll] = useState(false);
  const reasons = rows.map((row, index) => {
    const reason = leftOutReason(row, fileRows);
    return reason && `Row ${fileRows[index]!.line}: ${reason}`;
  });
  const wrong = reasons.filter((reason) => reason !== null);
  const emailed = rows.filter((row) => !row.noEmail);
  const count = (list: readonly CheckedRow[], outcome: CheckedRow["outcome"]) =>
    list.filter((row) => row.outcome === outcome).length;
  const fresh = count(emailed, "new");
  const known = count(emailed, "has_account");
  const already = count(rows, "already_in");
  const lines = [
    {
      n: fresh,
      text: `new here: ${fresh === 1 ? "gets" : "they get"} an account and an email`,
    },
    {
      n: known,
      text:
        known === 1
          ? "has an account: gets an email"
          : "have an account: they get an email",
    },
    {
      n: rows.length - emailed.length,
      text: "can't be emailed or turned these emails off: added without an email",
    },
    {
      n: already,
      text: `${already === 1 ? "is" : "are"} already in this workshop: nothing changes`,
      className: "text-(--muted)",
    },
  ];

  return (
    <>
      <ul className="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 p-0 text-[13px] text-(--text)">
        {lines.map((line) =>
          line.n > 0 ? (
            <li key={line.text} className="contents">
              <span className="text-right font-bold tabular-nums">
                {line.n}
              </span>
              <span className={line.className}>{line.text}</span>
            </li>
          ) : null,
        )}
        {wrong.length > 0 ? (
          <li className="contents">
            <span className="text-right font-bold text-amber-500 tabular-nums">
              {wrong.length}
            </span>
            <span className="wrap-anywhere">
              {wrong.length === 1
                ? "row can't be used and is left out"
                : "rows can't be used and are left out"}
              {wrong.slice(0, FIRST_REASONS).map((reason) => (
                <span key={reason} className="block text-(--muted)">
                  {reason}
                </span>
              ))}
              {wrong.length > FIRST_REASONS ? (
                <span className="block text-(--muted)">
                  and {wrong.length - FIRST_REASONS} more
                </span>
              ) : null}
            </span>
          </li>
        ) : null}
      </ul>
      <ul
        className={`m-0 list-none divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] border-0 border-y border-solid p-0 ${RULE}`}
      >
        {(showAll ? rows : rows.slice(0, FIRST_ROWS)).map((row, index) => {
          const reason = reasons[index];
          const detail = reason ?? (row.name ? row.email : null);
          return (
            <li
              key={fileRows[index]!.line}
              className="flex min-w-0 items-center gap-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-[13px] font-semibold text-(--text)">
                  {row.name || row.email || "No email"}
                </p>
                {detail ? (
                  <p className="m-0 text-[13px] wrap-anywhere text-(--muted)">
                    {detail}
                  </p>
                ) : null}
              </div>
              <span
                className={`shrink-0 text-[13px] ${
                  reason
                    ? "text-amber-500"
                    : row.outcome === "already_in"
                      ? "text-(--muted)"
                      : "text-(--text)"
                }`}
              >
                {OUTCOME_LABEL[row.outcome]}
              </span>
            </li>
          );
        })}
      </ul>
      {rows.length > FIRST_ROWS ? (
        <button
          type="button"
          onClick={() => setShowAll((open) => !open)}
          aria-expanded={showAll}
          className="relative tap-area w-fit cursor-pointer text-[13px]! font-semibold! text-(--accent-ink,var(--accent)) hover:underline"
        >
          {showAll ? "Show fewer rows" : `Show all ${rows.length} rows`}
        </button>
      ) : null}
    </>
  );
}

/**
 * One "Import CSV" button. Choosing a file only shows what it would do; "Add
 * N people" is what adds and emails them. Emails without an account get a
 * student account (they sign in with an emailed code). Meant for a wrapping
 * flex row: what it shows takes a row of its own under the buttons.
 */
export function WorkshopCsvImport({ workshopId }: { workshopId: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const checkRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const checking = useCheckWorkshopImport();
  const importRows = useImportWorkshopRegistrants();
  const [problem, setProblem] = useState<string | null>(null);
  const [showFormat, setShowFormat] = useState(false);
  const [picked, setPicked] = useState<{
    fileName: string;
    rows: FileRow[];
    /** Counts the choices, so a new file starts folded. */
    turn: number;
    /** The side panel, whose foot the check takes over. */
    panel: Element | null;
  } | null>(null);
  const turnRef = useRef(0);
  const titleId = useId();

  const request = (rows: readonly FileRow[]) => ({
    workshopId,
    rows: rows.map(({ email, name }) => ({ email, ...(name ? { name } : {}) })),
    createAccounts: true,
  });

  const start = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProblem(null);
    setPicked(null);
    checking.reset();
    importRows.reset();
    const rows = parseAttendeeCsv(await file.text());
    if (rows.length === 0) {
      setProblem("The file has no rows. Put one email per row.");
      return;
    }
    if (rows.length > WORKSHOP_IMPORT_MAX_ROWS) {
      setProblem(
        `The file has ${rows.length} rows; one import takes at most ${WORKSHOP_IMPORT_MAX_ROWS}. Split it into smaller files.`,
      );
      return;
    }
    turnRef.current += 1;
    setPicked({
      fileName: file.name,
      rows,
      turn: turnRef.current,
      panel: inputRef.current?.closest("[data-side-panel]") ?? null,
    });
    checking.mutate(request(rows));
  };

  const add = (rows: readonly FileRow[]) =>
    importRows.mutate(request(rows), {
      // Some may be in already: ask again, so the numbers stay true.
      onError: () => checking.mutate(request(rows)),
    });

  const cancel = () => {
    setPicked(null);
    chooseRef.current?.focus();
  };

  /** The list waiting for a yes: none once its people were added. */
  const pending = importRows.isSuccess ? null : picked;
  const checked = checking.data?.rows;
  const toAdd =
    checked?.filter(
      (row) => row.outcome === "new" || row.outcome === "has_account",
    ).length ?? 0;
  const result = importRows.data;
  const skipped = result?.skipped ?? [];

  // The button that was pressed is gone: the keyboard goes to what came.
  useEffect(() => {
    const card = checkRef.current;
    if (!checking.data || !card) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: "nearest" });
  }, [checking.data]);
  useEffect(() => {
    resultRef.current?.focus();
  }, [importRows.data]);

  const foot = pending ? (
    <>
      {/* One foot at a time: the workshop's own waits while this is open. */}
      <style>
        {"[data-side-panel] > form > div:last-child { display: none }"}
      </style>
      <div className="grid shrink-0 gap-3 border-0 border-t border-solid border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-5 pt-3.5 pb-4">
        {importRows.isError ? (
          <p role="alert" className="m-0 text-sm text-rose-500">
            {getApiError(importRows.error)?.message ??
              "The list could not be added."}{" "}
            Some people may already be in. Nobody is emailed twice.
          </p>
        ) : null}
        {toAdd > 0 ? (
          <p className="m-0 text-[13px] text-(--muted)">
            An email can&apos;t be taken back.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="quiet"
            elevation="flat"
            className="bg-transparent! px-2.5! hover:bg-(--hover)!"
            onClick={cancel}
            disabled={importRows.isPending}
          >
            Cancel
          </Button>
          {checking.isError ? (
            <Button onClick={() => checking.mutate(request(pending.rows))}>
              Try again
            </Button>
          ) : null}
          {toAdd > 0 ? (
            <Button
              onClick={() => add(pending.rows)}
              disabled={importRows.isPending}
            >
              {importRows.isPending
                ? "Adding…"
                : `Add ${toAdd} ${toAdd === 1 ? "person" : "people"}`}
            </Button>
          ) : null}
        </div>
      </div>
    </>
  ) : null;

  return (
    <>
      <button
        ref={chooseRef}
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={importRows.isPending}
        title="A CSV with an email column and, optionally, a name column"
        className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl bg-(--surface-strong) px-3.5 text-[13px] font-semibold text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) disabled:opacity-60"
      >
        <UploadSimple size={15} />
        Import CSV
      </button>
      <button
        type="button"
        onClick={() => setShowFormat((open) => !open)}
        aria-expanded={showFormat}
        className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] font-semibold text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
      >
        <FileCsv size={15} />
        CSV format
      </button>
      {showFormat ? (
        <div className="grid basis-full gap-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-3.5">
          <p className="text-[13px] text-(--muted)">
            One person per row. The first row names the columns:{" "}
            <span className="font-semibold text-(--text)">email</span>{" "}
            (required) and{" "}
            <span className="font-semibold text-(--text)">name</span>{" "}
            (optional). Up to {WORKSHOP_IMPORT_MAX_ROWS.toLocaleString("en-IN")}{" "}
            rows per file. Emails without an account get one; they sign in with
            a code sent to that email.
          </p>
          <div className="overflow-x-auto rounded-lg border border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            <table className="w-full min-w-[320px] border-collapse text-left font-mono text-xs">
              <thead className="bg-[color-mix(in_srgb,var(--surface-strong)_45%,transparent)] text-(--muted)">
                <tr>
                  {SAMPLE_ROWS[0]!.map((cell) => (
                    <th
                      key={cell}
                      scope="col"
                      className="px-3 py-2 font-semibold"
                    >
                      {cell}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[color-mix(in_srgb,var(--text)_6%,transparent)] text-(--text)">
                {SAMPLE_ROWS.slice(1).map((row) => (
                  <tr key={row[0]}>
                    <td className="px-3 py-2">{row[0]}</td>
                    <td className="px-3 py-2 text-(--muted)">
                      {row[1] || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <a
            href={SAMPLE_HREF}
            download="workshop-attendees-sample.csv"
            className="inline-flex h-9 w-fit items-center gap-2 rounded-xl bg-(--surface-strong) px-3.5 text-[13px] font-semibold text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
          >
            <DownloadSimple size={15} />
            Download sample CSV
          </a>
        </div>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv,text/plain"
        onChange={(event) => void start(event)}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />
      {problem ? (
        <p className="basis-full text-sm text-rose-500" role="alert">
          {problem}
        </p>
      ) : null}
      {pending ? (
        <div
          ref={checkRef}
          role="group"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="grid min-w-0 basis-full gap-3 rounded-xl border border-solid border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-4"
        >
          <div>
            <p
              id={titleId}
              className="m-0 text-sm font-semibold wrap-anywhere text-(--text)"
            >
              {checking.isError
                ? `${pending.fileName} could not be checked`
                : !checked
                  ? `Checking ${pending.fileName}…`
                  : toAdd > 0
                    ? `Add ${toAdd} ${toAdd === 1 ? "person" : "people"} from ${pending.fileName}?`
                    : `Nobody to add from ${pending.fileName}`}
            </p>
            {checking.isError ? (
              <p role="alert" className="m-0 mt-1 text-[13px] text-rose-500">
                {getApiError(checking.error)?.message ??
                  "The file could not be checked."}
              </p>
            ) : importRows.isIdle ? (
              <p className="m-0 mt-1 text-[13px] text-(--muted)">
                Nothing has happened yet.
              </p>
            ) : null}
          </div>
          {checked ? (
            <CheckedList
              key={pending.turn}
              rows={checked}
              fileRows={pending.rows}
            />
          ) : null}
        </div>
      ) : null}
      {foot && pending?.panel ? createPortal(foot, pending.panel) : foot}
      {result ? (
        <p
          ref={resultRef}
          tabIndex={-1}
          className="basis-full text-[13px] text-(--muted)"
          role="status"
        >
          {result.added} added
          {result.accountsCreated > 0
            ? ` (${result.accountsCreated} new accounts)`
            : ""}
          , {result.alreadyRegistered} already in
          {skipped.length > 0
            ? `, ${skipped.length} skipped: ${skipped
                .slice(0, 5)
                .map(
                  (entry) =>
                    `${entry.email || `row ${picked?.rows[entry.row - 1]?.line}`} (${REASON_LABEL[entry.reason]})`,
                )
                .join(", ")}${skipped.length > 5 ? "…" : ""}`
            : ""}
          .
        </p>
      ) : null}
    </>
  );
}
