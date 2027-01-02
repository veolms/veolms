import { useState, type ReactNode } from "react";
import type { StudentDeletionPreview } from "@veolms/contracts";
import {
  useDeactivateStudent,
  useDeleteStudent,
  useStudentDeletion,
} from "../services/students";
import {
  boxDangerClasses,
  boxFieldClasses,
  boxFooterClasses,
  boxQuietClasses,
  StudentBox,
} from "./StudentBox";

interface AccountBoxProps {
  username: string;
  studentName: string;
  /** The button the box opens at. */
  anchor: Element | null;
  onClose: () => void;
  setNotice?: (message: string) => void;
}

const textClasses = "m-0 text-xs/5 text-(--muted)";

const problem = (message: string | null): ReactNode =>
  message ? (
    <p role="alert" className="m-0 text-xs text-(--danger)">
      {message}
    </p>
  ) : null;

/** Closes the account; it can be restored. */
export function DeactivateStudentBox({
  username,
  studentName,
  anchor,
  onClose,
  setNotice,
}: AccountBoxProps) {
  const [reason, setReason] = useState("");
  const deactivate = useDeactivateStudent(username);
  return (
    <StudentBox
      title="Deactivate account"
      anchor={anchor}
      onClose={onClose}
      unsaved={reason !== ""}
      sending={deactivate.isPending}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          deactivate.mutate(
            { reason: reason.trim() || undefined },
            {
              onSuccess: () => {
                setNotice?.(`${studentName}'s account is deactivated`);
                onClose();
              },
            },
          );
        }}
      >
        <div className="grid gap-3 px-4 py-3">
          <p className={textClasses}>
            {studentName} is signed out everywhere and can&apos;t sign in, open
            courses or get messages from you. Nothing is deleted. You can
            restore the account at any time.
          </p>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-(--text-secondary)">
              Reason (only your team sees it)
            </span>
            <input
              type="text"
              name="reason"
              autoComplete="off"
              maxLength={500}
              placeholder="Optional"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className={boxFieldClasses}
            />
          </label>
          {problem(
            deactivate.error &&
              (deactivate.error.message || "Could not save. Please try again."),
          )}
        </div>
        <div className={boxFooterClasses}>
          <button type="button" className={boxQuietClasses} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={boxDangerClasses}
            disabled={deactivate.isPending}
          >
            {deactivate.isPending ? "Deactivating…" : "Deactivate"}
          </button>
        </div>
      </form>
    </StudentBox>
  );
}

const erasedLines = [
  ["courses", "course (their access)", "courses (their access)"],
  ["certificates", "certificate", "certificates"],
  ["posts", "question or comment", "questions and comments"],
  ["notes", "note", "notes"],
  ["messages", "chat message", "chat messages"],
  ["tickets", "support request", "support requests"],
  ["files", "uploaded file", "uploaded files"],
] as const;

function WhatGoes({ preview }: { preview: StudentDeletionPreview }) {
  const lines = erasedLines.filter(([key]) => preview[key] > 0);
  const { orders } = preview;
  const others = preview.posts + preview.messages + preview.tickets > 0;
  return (
    <>
      <div>
        <p className="m-0 mb-1 text-xs font-semibold text-(--text)">
          This will be erased
        </p>
        <ul className="m-0 list-disc pl-4.5 text-xs/5 text-(--muted)">
          <li>Name, email, number, sign-ins and progress</li>
          {lines.map(([key, one, many]) => (
            <li key={key}>
              {preview[key].toLocaleString()} {preview[key] === 1 ? one : many}
            </li>
          ))}
        </ul>
      </div>
      {others || orders ? (
        <p className={textClasses}>
          {others ? "Other people's answers stay. " : ""}
          {orders
            ? `${orders.toLocaleString()} payment ${orders === 1 ? "record stays" : "records stay"} for your accounts, without the name.`
            : ""}
        </p>
      ) : null}
      <p className={textClasses}>
        If they said no to marketing emails, a scrambled code of their address
        stays, so that they are not emailed again. If they stopped WhatsApp
        offers, the same is kept of their mobile number.
      </p>
    </>
  );
}

/** Erases the student for good, after their username is typed. */
export function DeleteStudentBox({
  username,
  studentName,
  closed,
  anchor,
  onClose,
  onDeleted,
  setNotice,
}: AccountBoxProps & {
  /** Already deactivated: there is nothing milder to offer. */
  closed: boolean;
  onDeleted: () => void;
}) {
  const [typed, setTyped] = useState("");
  const preview = useStudentDeletion(username);
  const remove = useDeleteStudent(username);
  const matches =
    typed.trim().replace(/^@/u, "").toLowerCase() === username.toLowerCase();
  return (
    <StudentBox
      title="Delete permanently"
      anchor={anchor}
      onClose={onClose}
      busy={remove.isPending}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!preview.data || !matches) return;
          remove.mutate(
            { studentId: preview.data.studentId, confirmUsername: typed },
            {
              onSuccess: () => {
                setNotice?.(`${studentName}'s account is deleted`);
                onDeleted();
              },
            },
          );
        }}
      >
        <div className="grid gap-3 px-4 py-3">
          <p className="m-0 text-xs/5 text-(--text)">
            <strong>This can&apos;t be undone.</strong>
            {closed
              ? null
              : ` To only keep ${studentName} out, deactivate the account instead.`}
          </p>
          {preview.data ? (
            <WhatGoes preview={preview.data} />
          ) : preview.isError ? (
            problem(
              preview.error.message || "Could not load. Please try again.",
            )
          ) : (
            <p role="status" className={textClasses}>
              Counting what will be erased…
            </p>
          )}
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-(--text-secondary)">
              Type{" "}
              <span className="font-mono break-all text-(--text)">
                {username}
              </span>{" "}
              to confirm
            </span>
            <input
              type="text"
              name="confirm-username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              className={`${boxFieldClasses} font-mono`}
            />
          </label>
          {problem(
            remove.error &&
              (remove.error.message || "Could not delete. Please try again."),
          )}
        </div>
        <div className={boxFooterClasses}>
          <button
            type="button"
            className={boxQuietClasses}
            disabled={remove.isPending}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className={boxDangerClasses}
            disabled={!preview.data || !matches || remove.isPending}
          >
            {remove.isPending ? "Deleting…" : "Delete permanently"}
          </button>
        </div>
      </form>
    </StudentBox>
  );
}
