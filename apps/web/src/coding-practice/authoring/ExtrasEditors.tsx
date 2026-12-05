import { useState } from "react";
import { LightbulbIcon } from "@phosphor-icons/react/Lightbulb";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { CodingHint, CodingMockRoute } from "@veolms/contracts";
import { CODING_LIMITS } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { OutlinedItem } from "../../components/lesson-editor/OutlinedItem";
import { Stepper } from "../../components/lesson-editor/Stepper";
import { ThemedSelect } from "../../ThemedSelect";
import {
  FIELD,
  HAIRLINE,
  IconAction,
  LAB_FIELD,
  MONO,
  SELECT_TRIGGER,
} from "../shared/ui";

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
        <IconTile colour="amber" icon={LightbulbIcon} size="lg" />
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

const METHODS: CodingMockRoute["method"][] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
];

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
  return (
    <textarea
      value={text}
      rows={4}
      spellCheck={false}
      aria-label={label}
      aria-invalid={invalid}
      onChange={(event) => {
        setText(event.target.value);
        try {
          onChange(JSON.parse(event.target.value));
          setInvalid(false);
        } catch {
          setInvalid(true);
        }
      }}
      className={`${FIELD} py-2 ${MONO} sm:text-[0.8125rem]! ${invalid ? "border-rose-500!" : ""}`}
    />
  );
}

/**
 * Routes the sandbox's fetch() answers. The sandbox has no network, so an
 * exercise that teaches fetch() lists what its API returns here.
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
    <div className="grid gap-3">
      <p className="text-sm text-(--text-secondary)">
        Code in this exercise has no internet. List the requests it may make and
        what they answer; anything else fails with a clear message.
      </p>
      {mocks.map((mock, index) => (
        <div
          key={index}
          className={`grid gap-2 rounded-xl border p-3 ${HAIRLINE}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-28">
              <ThemedSelect<CodingMockRoute["method"]>
                triggerClassName={SELECT_TRIGGER}
                value={mock.method}
                onValueChange={(method) => update(index, { method })}
                options={METHODS.map(
                  (method) =>
                    [method, method] as [CodingMockRoute["method"], string],
                )}
                ariaLabel={`Route ${index + 1} method`}
              />
            </div>
            <input
              value={mock.path}
              onChange={(event) => update(index, { path: event.target.value })}
              placeholder="/api/users"
              aria-label={`Route ${index + 1} path`}
              className={`${FIELD} h-10 min-w-40 flex-1 font-mono!`}
            />
            <label className="flex items-center gap-1.5 text-xs text-(--text-secondary)">
              Status
              <input
                type="number"
                min={100}
                max={599}
                value={mock.status}
                onChange={(event) =>
                  update(index, { status: Number(event.target.value) || 200 })
                }
                className={`${FIELD} h-10 w-20`}
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-(--text-secondary)">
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
                className={`${FIELD} h-10 w-20`}
              />
            </label>
            <IconAction
              label={`Remove route ${index + 1}`}
              onClick={() => onChange(mocks.filter((_, at) => at !== index))}
            >
              <Trash size={15} aria-hidden="true" />
            </IconAction>
          </div>
          <BodyField
            value={mock.body}
            label={`Route ${index + 1} response body (JSON)`}
            onChange={(body) => update(index, { body })}
          />
        </div>
      ))}
      <Button
        variant="quiet"
        elevation="flat"
        className="justify-self-start"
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
    </div>
  );
}
