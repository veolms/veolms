import { useId, useState } from "react";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { CodingTestCase } from "@veolms/contracts";
import { CODING_LIMITS } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { ChoiceButtons } from "../../components/lesson-editor/ChoiceButtons";
import { OutlinedItem } from "../../components/lesson-editor/OutlinedItem";
import { Switch } from "../../home-page-settings/homePageSettingsControls";
import {
  IconAction,
  InvalidValue,
  LAB_FIELD,
  LAB_LABEL,
  MONO,
} from "../shared/ui";

const COMPARE_OPTIONS: {
  value: CodingTestCase["compare"];
  label: string;
}[] = [
  { value: "deepEqual", label: "Exactly" },
  { value: "approx", label: "Number ±0.000001" },
];

function toJson(value: unknown) {
  try {
    return JSON.stringify(value === undefined ? null : value);
  } catch {
    return "null";
  }
}

/** A JSON cell: kept as typed while it does not parse, saved once it does. */
function JsonCell({
  value,
  onChange,
  label,
  wrapArray,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  label: string;
  /** Arguments are a list; the brackets are implied. */
  wrapArray?: boolean;
}) {
  const shown = wrapArray ? toJson(value).slice(1, -1) : toJson(value);
  const [text, setText] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  const problemId = useId();
  return (
    <>
      <textarea
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={invalid ? problemId : undefined}
        value={text}
        rows={1}
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          try {
            const parsed = JSON.parse(
              wrapArray ? `[${event.target.value}]` : event.target.value,
            );
            setInvalid(false);
            onChange(parsed);
          } catch {
            setInvalid(true);
          }
        }}
        className={`${LAB_FIELD} min-h-9.5 resize-y py-2 ${MONO} ${invalid ? "border-(--danger)!" : ""}`}
      />
      {invalid ? <InvalidValue id={problemId} /> : null}
    </>
  );
}

let nextId = 0;
const newId = () => `t${Date.now().toString(36)}${(nextId++).toString(36)}`;

/**
 * The tests of a JavaScript function exercise: a call and its expected
 * value per row.
 */
export function CasesTable({
  cases,
  onChange,
}: {
  cases: CodingTestCase[];
  onChange: (cases: CodingTestCase[]) => void;
}) {
  const update = (id: string, patch: Partial<CodingTestCase>) =>
    onChange(
      cases.map((test) => (test.id === id ? { ...test, ...patch } : test)),
    );
  return (
    <div className="grid gap-3">
      <p className="text-[0.8125rem] leading-normal text-(--le-text-3)">
        Write arguments as JSON, separated by commas. With no tests, learners
        just run their code and mark it done.
      </p>
      {cases.length > 0 ? (
        <ol className="grid gap-3">
          {cases.map((test, index) => (
            <li key={test.id}>
              <OutlinedItem
                number={index + 1}
                title={
                  <input
                    aria-label={`Test ${index + 1} name`}
                    value={test.name}
                    onChange={(event) =>
                      update(test.id, { name: event.target.value })
                    }
                    placeholder="What it checks"
                    className={`${LAB_FIELD} h-9.5`}
                  />
                }
                trailing={
                  <>
                    <span className="inline-flex items-center gap-2 text-[0.8125rem] text-(--le-text-2)">
                      <EyeSlash
                        size={15}
                        aria-hidden="true"
                        className="text-(--le-text-4)"
                      />
                      <span aria-hidden="true">Hidden</span>
                      <Switch
                        checked={test.hidden}
                        onChange={(hidden) => update(test.id, { hidden })}
                        label="Hidden"
                      />
                    </span>
                    <IconAction
                      label={`Remove test ${index + 1}`}
                      onClick={() =>
                        onChange(cases.filter((item) => item.id !== test.id))
                      }
                    >
                      <Trash
                        size={15}
                        aria-hidden="true"
                        className="text-(--danger)"
                      />
                    </IconAction>
                  </>
                }
              >
                <div className="grid gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto]">
                  <label className={LAB_LABEL}>
                    Arguments
                    <JsonCell
                      value={test.args}
                      wrapArray
                      label={`Test ${index + 1} arguments`}
                      onChange={(args) =>
                        update(test.id, {
                          args: Array.isArray(args) ? args : [args],
                        })
                      }
                    />
                  </label>
                  <label className={LAB_LABEL}>
                    Expected
                    <JsonCell
                      key={toJson(test.expected)}
                      value={test.expected}
                      label={`Test ${index + 1} expected value`}
                      onChange={(expected) => update(test.id, { expected })}
                    />
                  </label>
                  <div className={LAB_LABEL}>
                    <span aria-hidden="true">Compare</span>
                    <ChoiceButtons
                      label={`Test ${index + 1} comparison`}
                      value={test.compare}
                      onChange={(compare) => update(test.id, { compare })}
                      options={COMPARE_OPTIONS}
                    />
                  </div>
                </div>
              </OutlinedItem>
            </li>
          ))}
        </ol>
      ) : null}
      <Button
        variant="helper"
        elevation="flat"
        className="justify-self-start"
        disabled={cases.length >= CODING_LIMITS.maxTests}
        onClick={() =>
          onChange([
            ...cases,
            {
              id: newId(),
              name: `Test ${cases.length + 1}`,
              args: [],
              expected: null,
              compare: "deepEqual",
              hidden: false,
            },
          ])
        }
      >
        <Plus size={16} weight="bold" aria-hidden="true" />
        Add a test
      </Button>
    </div>
  );
}
