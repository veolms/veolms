import { useRef, useState, type ChangeEvent } from "react";
import {
  WORKSHOP_IMPORT_MAX_ROWS,
  type ImportWorkshopRegistrantsResponse,
} from "@veolms/contracts";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { getApiError } from "../lib/api-error";
import { useImportWorkshopRegistrants } from "../services/workshops";
import { WindowButtons } from "./LivePanelParts";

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

/**
 * Reads email and name columns from a spreadsheet export. A header row is
 * used when it names an "email" column (and a "name" one); otherwise the
 * first cell holding an @ is the email and the cell after it the name.
 */
export function parseAttendeeCsv(
  text: string,
): { email: string; name?: string }[] {
  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0]!).map((cell) => cell.toLowerCase());
  const emailColumn = header.findIndex((cell) =>
    /^(e-?mail|email address)$/.test(cell),
  );
  const nameColumn = header.findIndex((cell) =>
    /^(name|full name|display name)$/.test(cell),
  );
  const rows = emailColumn >= 0 ? lines.slice(1) : lines;
  return rows.map((line) => {
    const cells = splitCsvLine(line);
    if (emailColumn >= 0) {
      const name = nameColumn >= 0 ? cells[nameColumn] : undefined;
      return { email: cells[emailColumn] ?? "", ...(name ? { name } : {}) };
    }
    const at = cells.findIndex((cell) => cell.includes("@"));
    const email = at >= 0 ? cells[at]! : (cells[0] ?? "");
    const name = at >= 0 ? cells[at + 1] : undefined;
    return { email, ...(name ? { name } : {}) };
  });
}

/**
 * What the window "Import a list" holds. Emails without an account get a
 * student account (they sign in with an emailed code).
 */
export function WorkshopImport({
  workshopId,
  importRows,
  onClose,
}: {
  workshopId: string;
  importRows: ReturnType<typeof useImportWorkshopRegistrants>;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] =
    useState<ImportWorkshopRegistrantsResponse | null>(null);

  const start = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProblem(null);
    setResult(null);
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
    importRows.mutate(
      { workshopId, rows, createAccounts: true },
      {
        onSuccess: (response) => setResult(response),
        onError: (error) =>
          setProblem(
            getApiError(error)?.message ?? "The file could not be imported.",
          ),
      },
    );
  };

  const skipped = result?.skipped ?? [];

  return (
    <>
      <p className="m-0 text-[0.8125rem]/5 text-(--muted)">
        The first row names the columns: <b>email</b>, and <b>name</b> if you
        have it. Up to {WORKSHOP_IMPORT_MAX_ROWS.toLocaleString("en-IN")} people
        in one file. Who has no account gets one, and signs in with a code sent
        to that email.
      </p>
      <a
        href={SAMPLE_HREF}
        download="workshop-attendees-sample.csv"
        className="inline-flex min-h-10 w-fit items-center gap-2 text-sm font-semibold text-(--text) hover:underline"
      >
        <DownloadSimple size={17} aria-hidden="true" />
        Download an example file
      </a>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv,text/plain"
        aria-label="CSV file"
        onChange={(event) => void start(event)}
        className="hidden"
      />
      {problem ? (
        <p className="m-0 text-sm text-rose-500" role="alert">
          {problem}
        </p>
      ) : null}
      {result ? (
        <p
          className="m-0 text-sm [overflow-wrap:anywhere] text-(--text)"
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
                    `${entry.email || `row ${entry.row}`} (${REASON_LABEL[entry.reason]})`,
                )
                .join(", ")}${skipped.length > 5 ? "…" : ""}`
            : ""}
          .
        </p>
      ) : null}
      <WindowButtons
        no={result ? "Close" : "Cancel"}
        yes={
          importRows.isPending
            ? "Importing…"
            : result
              ? "Pick another file"
              : "Pick a file"
        }
        busy={importRows.isPending}
        onNo={onClose}
        onYes={() => inputRef.current?.click()}
      />
    </>
  );
}
