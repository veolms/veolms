import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import {
  ASSISTANT_DEFAULT_OPTIONS,
  ASSISTANT_EFFORTS,
  ASSISTANT_MODELS,
  type AssistantEffort,
  type AssistantModel,
} from "@veolms/contracts";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { getApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import {
  useAssistantInfo,
  useSetAssistantOptions,
} from "../../services/assistant";

const pill =
  "inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2.5 text-[0.78rem] font-medium text-(--muted) hover:bg-(--chat-hover) hover:text-(--text) disabled:opacity-60";

function Choice<Id extends string>({
  label,
  value,
  items,
  onPick,
  disabled,
}: {
  label: string;
  value: Id;
  items: ReadonlyArray<{ id: Id; label: string; hint: string }>;
  onPick: (id: Id) => void;
  disabled: boolean;
}) {
  const current = items.find((item) => item.id === value) ?? items[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${label}: ${current?.label ?? value}`}
        disabled={disabled}
        className={pill}
      >
        {current?.label ?? value}
        <CaretDown size={11} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60 min-w-0">
        {items.map((item) => (
          <DropdownMenuItem key={item.id} onClick={() => onPick(item.id)}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[0.86rem] font-medium">{item.label}</span>
              <span className="text-[0.75rem] text-(--muted)">{item.hint}</span>
            </span>
            <Check
              size={15}
              aria-hidden="true"
              className={cn(
                "shrink-0 text-(--accent-ink,var(--accent))",
                item.id !== value && "invisible",
              )}
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Above the Claude chat's message box, as in the Claude app: which model
 * answers your next messages and how hard it thinks. Yours alone; Opus
 * and medium unless you change them.
 */
export function AssistantOptionsBar({
  onError,
}: {
  onError: (message: string) => void;
}) {
  const info = useAssistantInfo();
  const save = useSetAssistantOptions();
  const options = info.data?.options ?? ASSISTANT_DEFAULT_OPTIONS;
  const offered = new Set<AssistantModel>(
    info.data?.models ?? ASSISTANT_MODELS.map((model) => model.id),
  );
  const models = ASSISTANT_MODELS.filter((model) => offered.has(model.id));
  const pick = (input: { model?: AssistantModel; effort?: AssistantEffort }) =>
    save.mutate(input, {
      onError: (error) => onError(getApiError(error).message),
    });

  return (
    <div
      className="mb-1 flex items-center gap-0.5"
      role="group"
      aria-label="Model and effort"
    >
      <Choice
        label="Model"
        value={options.model}
        items={models}
        disabled={save.isPending}
        onPick={(model) => model !== options.model && pick({ model })}
      />
      <Choice
        label="Effort"
        value={options.effort}
        items={ASSISTANT_EFFORTS}
        disabled={save.isPending}
        onPick={(effort) => effort !== options.effort && pick({ effort })}
      />
    </div>
  );
}
