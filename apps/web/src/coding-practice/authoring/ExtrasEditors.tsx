import { useId, useState } from "react";
import { SignpostIcon } from "@phosphor-icons/react/Signpost";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { CodingHint, CodingMockRoute } from "@veolms/contracts";
import { CODING_LIMITS } from "@veolms/contracts";
import { Button } from "../../components/Button";
import {
  DescribedSelect,
  type DescribedSelectOption,
} from "../../components/lesson-editor/DescribedSelect";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { OutlinedItem } from "../../components/lesson-editor/OutlinedItem";
import { SettingRow } from "../../components/lesson-editor/SettingRow";
import { Stepper } from "../../components/lesson-editor/Stepper";
import { IconAction, InvalidValue, LAB_FIELD, MONO } from "../shared/ui";

let counter = 0;
const newId = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Hints, shown one by one; each may wait for some failed submits. */
export function HintsEditor({
  hints,
  onChange,
}: {
  hints: CodingHint[];
  onChange: (hints: CodingHint[]) => void;
}) {
  const update = (id: string, patch: Partial<CodingHint>) =>
    onChange(
      hints.map((hint) => (hint.id === id ? { ...hint, ...patch } : hint)),
    );
  const addHint = (place: string) => (
    <Button
      variant="helper"
      elevation="flat"
      className={place}
      disabled={hints.length >= CODING_LIMITS.maxHints}
      onClick={() =>
        onChange([
          ...hints,
          {
            id: newId("h"),
            body: "",
            unlockAfterFailedSubmits: hints.length,
          },
        ])
      }
    >
      <Plus size={16} weight="bold" aria-hidden="true" />
      Add a hint
    </Button>
  );
  if (hints.length === 0) {
    return (
      <div className="grid justify-items-center gap-3 rounded-xl border border-dashed border-(--le-field-line) px-4 py-8 text-center">
        <IconTile colour="teal" icon={SignpostIcon} size="lg" />
        <p className="text-sm text-(--le-text-2)">
          No hints yet. Learners open them one at a time when they are stuck.
        </p>
        {addHint("justify-self-center")}
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <ol className="grid gap-3">
        {hints.map((hint, index) => (
          <li key={hint.id}>
            <OutlinedItem
              number={index + 1}
              title={
                <textarea
                  value={hint.body}
                  onChange={(event) =>
                    update(hint.id, { body: event.target.value })
                  }
                  rows={3}
                  aria-label={`Hint ${index + 1}`}
                  placeholder="Think about what happens when the array is empty."
                  className={`${LAB_FIELD} resize-y py-2 leading-normal`}
                />
              }
              trailing={
                <IconAction
                  label={`Remove hint ${index + 1}`}
                  onClick={() =>
                    onChange(hints.filter((item) => item.id !== hint.id))
                  }
                >
                  <Trash
                    size={15}
                    aria-hidden="true"
                    className="text-(--danger)"
                  />
                </IconAction>
              }
            >
              <div className="flex flex-wrap items-center gap-2 pl-9 text-[0.8125rem] text-(--le-text-2)">
                <span aria-hidden="true">Opens after</span>
                <Stepper
                  label={`Hint ${index + 1}: failed submits before it opens`}
                  value={hint.unlockAfterFailedSubmits}
                  min={0}
                  max={50}
                  onChange={(unlockAfterFailedSubmits) =>
                    update(hint.id, { unlockAfterFailedSubmits })
                  }
                />
                <span aria-hidden="true">failed submits</span>
              </div>
            </OutlinedItem>
          </li>
        ))}
      </ol>
      {addHint("justify-self-start")}
    </div>
  );
}

const METHOD_OPTIONS: DescribedSelectOption<CodingMockRoute["method"]>[] = (
  ["GET", "POST", "PUT", "PATCH", "DELETE"] as const
).map((method) => ({ value: method, label: method }));

function BodyField({
  value,
  onChange,
  label,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  label: string;
}) {
  const [text, setText] = useState(() =>
    JSON.stringify(value ?? null, null, 2),
  );
  const [invalid, setInvalid] = useState(false);
  const problemId = useId();
  return (
    <>
      <textarea
        value={text}
        rows={4}
        spellCheck={false}
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={invalid ? problemId : undefined}
        onChange={(event) => {
          setText(event.target.value);
          try {
            onChange(JSON.parse(event.target.value));
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
        className={`${LAB_FIELD} py-2 ${MONO} ${invalid ? "border-(--danger)!" : ""}`}
      />
      {invalid ? <InvalidValue id={problemId} /> : null}
    </>
  );
}

/**
 * Routes the sandbox's fetch() answers. The sandbox has no network, so a
 * lab that teaches fetch() lists what its API returns here: the "Allowed
 * requests" row of the Settings tab, then each route as a numbered block.
 */
export function MocksEditor({
  mocks,
  onChange,
}: {
  mocks: CodingMockRoute[];
  onChange: (mocks: CodingMockRoute[]) => void;
}) {
  const update = (index: number, patch: Partial<CodingMockRoute>) =>
    onChange(
      mocks.map((mock, at) => (at === index ? { ...mock, ...patch } : mock)),
    );
  return (
    <>
      <SettingRow
        name="Allowed requests"
        reason={
          mocks.length === 0
            ? "None yet. Anything not listed fails with a clear message."
            : "Anything not listed fails with a clear message."
        }
      >
        <Button
          variant="helper"
          elevation="flat"
          disabled={mocks.length >= CODING_LIMITS.maxMocks}
          onClick={() =>
            onChange([
              ...mocks,
              {
                method: "GET",
                path: "/api/items",
                status: 200,
                body: [],
                delayMs: 300,
              },
            ])
          }
        >
          <Plus size={16} weight="bold" aria-hidden="true" />
          Add a route
        </Button>
      </SettingRow>
      {mocks.length > 0 ? (
        <ol className="grid gap-3 pb-3.75">
          {mocks.map((mock, index) => (
            <li key={index}>
              <OutlinedItem
                number={index + 1}
                title={
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-32 shrink-0">
                      <DescribedSelect<CodingMockRoute["method"]>
                        value={mock.method}
                        onValueChange={(method) => update(index, { method })}
                        options={METHOD_OPTIONS}
                        ariaLabel={`Route ${index + 1} method`}
                      />
                    </div>
                    <input
                      value={mock.path}
                      onChange={(event) =>
                        update(index, { path: event.target.value })
                      }
                      placeholder="/api/users"
                      aria-label={`Route ${index + 1} path`}
                      className={`${LAB_FIELD} h-9.5 min-w-40 flex-1 font-mono!`}
                    />
                  </div>
                }
                trailing={
                  <IconAction
                    label={`Remove route ${index + 1}`}
                    onClick={() =>
                      onChange(mocks.filter((_, at) => at !== index))
                    }
                  >
                    <Trash
                      size={15}
                      aria-hidden="true"
                      className="text-(--danger)"
                    />
                  </IconAction>
                }
              >
                <div className="flex flex-wrap items-center gap-3 text-xs text-(--le-text-2)">
                  <label className="flex items-center gap-1.5">
                    Status
                    <input
                      type="number"
                      min={100}
                      max={599}
                      value={mock.status}
                      onChange={(event) =>
                        update(index, {
                          status: Number(event.target.value) || 200,
                        })
                      }
                      className={`${LAB_FIELD} h-9.5 w-20`}
                    />
                  </label>
                  <label className="flex items-center gap-1.5">
                    Delay ms
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={mock.delayMs}
                      onChange={(event) =>
                        update(index, {
                          delayMs: Math.min(
                            5000,
                            Math.max(0, Number(event.target.value) || 0),
                          ),
                        })
                      }
                      className={`${LAB_FIELD} h-9.5 w-20`}
                    />
                  </label>
                </div>
                <BodyField
                  value={mock.body}
                  label={`Route ${index + 1} response body (JSON)`}
                  onChange={(body) => update(index, { body })}
                />
              </OutlinedItem>
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}
