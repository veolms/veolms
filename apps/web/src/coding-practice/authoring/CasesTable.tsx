import { useId, useState } from "react";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { CodingGeneratedInput, CodingTestCase } from "@veolms/contracts";
import { CODING_LIMITS } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { ChoiceButtons } from "../../components/lesson-editor/ChoiceButtons";
import { DescribedSelect } from "../../components/lesson-editor/DescribedSelect";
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

const BIG_LABEL =
  "grid content-start gap-1.5 text-sm font-semibold text-(--le-text-2)";
const BIG_HELP = "text-sm font-normal leading-normal text-(--le-text-3)";

/** A whole number kept as typed; it is brought into range when the box is left. */
function WholeNumberInput({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const read = (typed: string) =>
    typed.trim() && Number.isFinite(Number(typed))
      ? Math.trunc(Number(typed))
      : null;
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={text ?? value}
      onChange={(event) => {
        setText(event.target.value);
        // Kept at once when in range, so a Save from the keyboard has it.
        const typed = read(event.target.value);
        if (typed !== null && typed >= min && typed <= max) onChange(typed);
      }}
      onBlur={() => {
        const typed = text === null ? null : read(text);
        if (typed !== null) onChange(Math.min(max, Math.max(min, typed)));
        setText(null);
      }}
      className={`${LAB_FIELD} h-9.5`}
    />
  );
}

/** Where a big test's input comes from: a hidden file's function. */
function BigInputFields({
  number,
  input,
  hiddenFiles,
  onChange,
}: {
  number: number;
  input: CodingGeneratedInput;
  hiddenFiles: string[];
  onChange: (input: CodingGeneratedInput) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className={BIG_LABEL}>
        <span aria-hidden="true">Function file</span>
        <DescribedSelect<string>
          value={input.file}
          onValueChange={(file) => onChange({ ...input, file })}
          options={[...new Set([...hiddenFiles, input.file])].map((path) => ({
            value: path,
            label: path,
          }))}
          ariaLabel={`Test ${number} function file`}
        />
        <span className={BIG_HELP}>
          A file you marked hidden in Starter code.
        </span>
      </div>
      <label className={BIG_LABEL}>
        Function name
        <input
          value={input.name}
          spellCheck={false}
          onChange={(event) =>
            onChange({ ...input, name: event.target.value.trim() })
          }
          className={`${LAB_FIELD} h-9.5 ${MONO}`}
        />
        <span className={BIG_HELP}>
          It gets (seed, size) and returns the list of arguments.
        </span>
      </label>
      <label className={BIG_LABEL}>
        Seed
        <WholeNumberInput
          min={0}
          max={2 ** 31 - 1}
          value={input.seed}
          onChange={(seed) => onChange({ ...input, seed })}
        />
        <span className={BIG_HELP}>
          The same seed must always build the same input.
        </span>
      </label>
      <label className={BIG_LABEL}>
        Size
        <WholeNumberInput
          min={1}
          max={10_000_000}
          value={input.size}
          onChange={(size) => onChange({ ...input, size })}
        />
        <span className={BIG_HELP}>How big the input is, such as 2000000.</span>
      </label>
    </div>
  );
}

/** What the "Big test" switch takes off a test, either way. */
export type SwitchedTests = Map<
  string,
  {
    normal?: Pick<CodingTestCase, "args" | "expected" | "hidden">;
    generate?: CodingTestCase["generate"];
  }
>;

let nextId = 0;
const newId = () => `t${Date.now().toString(36)}${(nextId++).toString(36)}`;

/**
 * The tests of a JavaScript function exercise: a call and its expected
 * value per row.
 */
export function CasesTable({
  cases,
  hiddenFiles,
  switchedTests,
  onChange,
}: {
  cases: CodingTestCase[];
  /** Starter files learners do not see: a big test's function lives in one. */
  hiddenFiles: string[];
  /** Filled here and owned by the editor: this table is closed on other tabs. */
  switchedTests: SwitchedTests;
  onChange: (cases: CodingTestCase[]) => void;
}) {
  const update = (id: string, patch: Partial<CodingTestCase>) =>
    onChange(
      cases.map((test) => (test.id === id ? { ...test, ...patch } : test)),
    );
  const setBig = (id: string, big: boolean) =>
    onChange(
      cases.map((test) => {
        if (test.id !== id) return test;
        const { generate, answer: _answer, ...plain } = test;
        const kept = switchedTests.get(id);
        if (!big) {
          switchedTests.set(id, { ...kept, generate });
          return { ...plain, ...kept?.normal };
        }
        const { args, expected, hidden } = plain;
        switchedTests.set(id, { ...kept, normal: { args, expected, hidden } });
        return {
          ...plain,
          args: [],
          expected: null,
          hidden: true,
          generate: kept?.generate ?? {
            file: hiddenFiles[0] ?? "generate.js",
            name: "generate",
            seed: 1,
            size: 100_000,
          },
        };
      }),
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
                    <span className="inline-flex items-center gap-2 text-sm text-(--le-text-2)">
                      <span aria-hidden="true">Big test</span>
                      <Switch
                        checked={Boolean(test.generate)}
                        onChange={(big) => setBig(test.id, big)}
                        label={`Test ${index + 1} is a big test`}
                      />
                    </span>
                    {test.generate ? null : (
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
                    )}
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
                {test.generate ? (
                  <>
                    <p className={BIG_HELP}>
                      Always hidden, and only our server runs it, on Submit.
                      Check tests skips it. Also write a slow answer in the
                      Answer tab.
                    </p>
                    <BigInputFields
                      number={index + 1}
                      input={test.generate}
                      hiddenFiles={hiddenFiles}
                      onChange={(generate) => update(test.id, { generate })}
                    />
                  </>
                ) : null}
                <div
                  className={
                    test.generate
                      ? "grid justify-start"
                      : "grid gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto]"
                  }
                >
                  {test.generate ? null : (
                    <>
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
                    </>
                  )}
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
