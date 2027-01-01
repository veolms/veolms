import { useState } from "react";
import type { VeoHelpAnswer, VeoHelpAnswerText } from "@veolms/contracts";

import { Button } from "../components/Button";
import { inputClass } from "../components/formStyles";
import { getApiError } from "../lib/api-error";
import {
  useAddVeoHelpAnswer,
  useAddVeoHelpStarters,
  useApproveVeoHelpAnswer,
  useRemoveVeoHelpAnswer,
  useSaveVeoHelpAnswer,
  useVeoHelpAnswers,
  useWithdrawVeoHelpAnswer,
} from "../services/veo-agent";
import { StatusNote } from "../settings/SettingsControls";
import { askFirst } from "../shell/askFirst";
import { PlatformSettingsStatus } from "./PlatformSettingsStatus";

const AREA = `${inputClass} h-auto! w-full resize-y py-2 leading-relaxed`;
const LABEL = "mb-1.5 block text-xs font-semibold text-(--text-secondary)";
const EMPTY: VeoHelpAnswerText = {
  question: "",
  en: "",
  hi: null,
  hinglish: null,
};

type Notify = ((message: string) => void) | undefined;

/** Writes a new answer or changes one. What is approved stays until the next approval. */
function AnswerForm({
  id,
  start,
  saving,
  onSave,
  onCancel,
}: {
  id: string;
  start: VeoHelpAnswerText;
  saving: boolean;
  onSave: (draft: VeoHelpAnswerText) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(start);
  const ready = draft.question.trim().length >= 3 && draft.en.trim() !== "";
  const area = (
    key: "en" | "hi" | "hinglish",
    label: string,
    placeholder = "",
  ) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={LABEL}>
        {label}
      </label>
      <textarea
        id={`${id}-${key}`}
        rows={3}
        maxLength={1500}
        placeholder={placeholder}
        value={draft[key] ?? ""}
        onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
        className={AREA}
      />
    </div>
  );
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onSave({
          question: draft.question.trim(),
          en: draft.en.trim(),
          hi: draft.hi?.trim() || null,
          hinglish: draft.hinglish?.trim() || null,
        });
      }}
    >
      <div>
        <label htmlFor={`${id}-question`} className={LABEL}>
          What people ask
        </label>
        <input
          id={`${id}-question`}
          maxLength={300}
          placeholder="Where is my certificate? How do I download it?"
          value={draft.question}
          onChange={(event) =>
            setDraft({ ...draft, question: event.target.value })
          }
          className={`${inputClass} w-full`}
        />
      </div>
      {area("en", "Answer in English")}
      {area("hi", "Answer in Hindi (optional)")}
      {area("hinglish", "Answer in Hinglish (optional)")}
      <p className="m-0 text-xs text-(--muted)">
        Without a Hindi or Hinglish answer, the English one is sent.
      </p>
      <div className="flex gap-2">
        <Button type="submit" disabled={!ready || saving}>
          Save draft
        </Button>
        <Button type="button" variant="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function AnswerRow({
  answer,
  setNotice,
}: {
  answer: VeoHelpAnswer;
  setNotice: Notify;
}) {
  // The version whose text is in the form: a newer one is not written over.
  const [editing, setEditing] = useState<number | null>(null);
  const save = useSaveVeoHelpAnswer();
  const approve = useApproveVeoHelpAnswer();
  const withdraw = useWithdrawVeoHelpAnswer();
  const remove = useRemoveVeoHelpAnswer();
  const busy =
    save.isPending ||
    approve.isPending ||
    withdraw.isPending ||
    remove.isPending;
  const { id, version, draft } = answer;
  const told = (message: string) => ({
    onSuccess: () => setNotice?.(message),
    onError: (error: unknown) => setNotice?.(getApiError(error).message),
  });
  const waits = !answer.approved || answer.changed;
  return (
    <li className="grid gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] py-4 first:border-t-0">
      {editing !== null ? (
        <AnswerForm
          id={`help-${id}`}
          start={draft}
          saving={save.isPending}
          onCancel={() => setEditing(null)}
          onSave={(next) =>
            save.mutate(
              { id, version: editing, draft: next },
              {
                onError: (error) => setNotice?.(getApiError(error).message),
                onSuccess: () => {
                  setEditing(null);
                  setNotice?.(
                    "Draft saved. Approve it when it is ready to send.",
                  );
                },
              },
            )
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sm text-(--text)">{draft.question}</strong>
            <StatusNote>
              {!answer.approved
                ? "Draft, not sent"
                : answer.changed
                  ? "Approved, new draft waits"
                  : "Approved"}
            </StatusNote>
          </div>
          {(["en", "hi", "hinglish"] as const).map((language) =>
            draft[language] ? (
              <p
                key={language}
                lang={language === "hi" ? "hi" : "en"}
                className="m-0 text-sm break-words whitespace-pre-wrap text-(--muted)"
              >
                {draft[language]}
              </p>
            ) : null,
          )}
          {answer.approvedBy ? (
            <p className="m-0 text-xs text-(--muted)">
              Approved by {answer.approvedBy}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {waits ? (
              <Button
                type="button"
                disabled={busy}
                onClick={() =>
                  approve.mutate(
                    { id, version },
                    told("Approved. Veo can send this answer."),
                  )
                }
              >
                Approve
              </Button>
            ) : null}
            <Button
              type="button"
              variant="quiet"
              disabled={busy}
              onClick={() => setEditing(version)}
            >
              Edit
            </Button>
            {answer.approved ? (
              <Button
                type="button"
                variant="quiet"
                disabled={busy}
                onClick={() =>
                  withdraw.mutate(id, told("Veo no longer sends this answer."))
                }
              >
                Stop sending
              </Button>
            ) : null}
            <Button
              type="button"
              variant="quiet"
              disabled={busy}
              onClick={() =>
                askFirst(
                  {
                    title: "Delete this help answer?",
                    description:
                      "Veo stops sending it. It can't be brought back.",
                    confirmLabel: "Delete",
                  },
                  () => remove.mutate(id, told("Help answer deleted.")),
                )
              }
            >
              Delete
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

/** Platform → AI: the answers Veo may send, written and approved here. */
export function VeoHelpAnswers({ setNotice }: { setNotice: Notify }) {
  const query = useVeoHelpAnswers();
  const add = useAddVeoHelpAnswer();
  const starters = useAddVeoHelpStarters();
  const [adding, setAdding] = useState(false);
  const failed = (error: unknown) => setNotice?.(getApiError(error).message);
  if (query.data === null) return null;
  return (
    <div className="mt-6">
      <h4 className="m-0 text-sm font-semibold text-(--text)">Help answers</h4>
      <p className="mt-1 mb-3 text-sm text-(--muted)">
        Veo sends only approved answers, word for word, and then asks if the
        problem is solved. If it is not, it offers a ticket with the
        conversation in it.
      </p>
      {query.data ? (
        <>
          {adding ? (
            <AnswerForm
              id="help-new"
              start={EMPTY}
              saving={add.isPending}
              onCancel={() => setAdding(false)}
              onSave={(draft) =>
                add.mutate(draft, {
                  onSuccess: () => {
                    setAdding(false);
                    setNotice?.(
                      "Draft saved. Approve it when it is ready to send.",
                    );
                  },
                  onError: failed,
                })
              }
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="quiet"
                onClick={() => setAdding(true)}
              >
                Write an answer
              </Button>
              {query.data.answers.length === 0 ? (
                <Button
                  type="button"
                  variant="quiet"
                  disabled={starters.isPending}
                  onClick={() =>
                    starters.mutate(undefined, { onError: failed })
                  }
                >
                  Start from Veo&rsquo;s usual answers
                </Button>
              ) : null}
            </div>
          )}
          <ul className="m-0 mt-2 list-none p-0">
            {query.data.answers.map((answer) => (
              <AnswerRow
                key={answer.id}
                answer={answer}
                setNotice={setNotice}
              />
            ))}
          </ul>
        </>
      ) : (
        <PlatformSettingsStatus
          isError={query.isError}
          onRetry={() => void query.refetch()}
        />
      )}
    </div>
  );
}
