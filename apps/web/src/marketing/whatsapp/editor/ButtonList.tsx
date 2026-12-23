import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  regroupWhatsAppButtons,
  type WhatsAppButton,
  type WhatsAppParameterFormat,
  type WhatsAppTemplateKind,
} from "@veolms/contracts";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { DotsSixVerticalIcon as Handle } from "@phosphor-icons/react/DotsSixVertical";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useState, type KeyboardEvent } from "react";

import { buttonClassName } from "../../../components/Button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { moveCourseBy } from "../../../courses/reorder/courseOrder";
import { useCourseDragOrder } from "../../../courses/reorder/useCourseDragOrder";
import { cn } from "../../../lib/utils";
import { buttonChoices, choiceIdOf } from "./buttonChoices";
import { ButtonFields } from "./ButtonFields";
import { Field } from "./problems";
import { changeButtonType, newButton } from "./templateDraft";

export const handleClass =
  "grid h-11 w-7 shrink-0 cursor-grab touch-none place-items-center rounded-lg border-none bg-transparent p-0 text-(--muted) select-none hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) active:cursor-grabbing";
export const removeClass =
  "grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)";

interface ButtonListProps {
  buttons: readonly WhatsAppButton[];
  kind: WhatsAppTemplateKind;
  format: WhatsAppParameterFormat;
  /** "buttons" or "cards.1.buttons". */
  path: string;
  onCard?: boolean;
  onChange: (buttons: WhatsAppButton[]) => void;
}

/** The quick replies, or the calls to action: dragged within their group. */
function ButtonGroup({
  title,
  places,
  buttons,
  kind,
  format,
  path,
  onCard = false,
  onChange,
}: ButtonListProps & {
  title: string;
  /** Where this group's buttons are among all of them. */
  places: readonly number[];
}) {
  const [handleId, setHandleId] = useState<string | null>(null);
  const ids = places.map((place) => `${path}:${place}`);
  const placeOf = (id: string) => places[ids.indexOf(id)]!;
  const drag = useCourseDragOrder(ids, reorder);
  const quick = title === "Quick reply";

  function replace(place: number, next: WhatsAppButton) {
    onChange(buttons.map((item, other) => (other === place ? next : item)));
  }

  function reorder(order: string[]) {
    const next = [...buttons];
    order.forEach((id, index) => {
      next[places[index]!] = buttons[placeOf(id)]!;
    });
    onChange(next);
  }

  return (
    <section aria-label={title} className="min-w-0">
      <h3 className="m-0 text-[13px] font-semibold text-(--text)">
        {title}
        <span className="font-normal text-(--muted)"> • Optional</span>
      </h3>
      <ol className="m-0 mt-2 grid list-none gap-4 rounded-xl border border-solid border-[color-mix(in_srgb,var(--text)_10%,transparent)] p-3">
        {drag.order.map((id) => {
          const place = placeOf(id);
          const button = buttons[place];
          if (!button) return null;
          const name =
            button.type === "copy_code"
              ? "Copy offer code"
              : button.text || `button ${place + 1}`;
          const handlers = drag.handlersFor(id, name);
          const others = buttons.filter((_, other) => other !== place);
          const choices = buttonChoices(others, kind, onCard).filter(
            (choice) =>
              (choice.type === "quick_reply") === quick &&
              (!choice.full || choice.id === choiceIdOf(button)),
          );
          return (
            <li
              key={id}
              draggable={handleId === id}
              {...handlers}
              onDragEnd={() => {
                handlers.onDragEnd();
                setHandleId(null);
              }}
              data-course-drop-id={id}
              className={cn(
                "flex min-w-0 items-start gap-1",
                drag.draggedId === id && "opacity-60",
              )}
            >
              <button
                type="button"
                aria-label={`Move ${name}. Use the up and down arrow keys.`}
                title="Drag to reorder"
                onPointerEnter={() => setHandleId(id)}
                onPointerDown={(event) => {
                  setHandleId(id);
                  drag.pointerHandlersFor(id).onPointerDown(event);
                }}
                onPointerLeave={() => {
                  if (!drag.draggedId) setHandleId(null);
                }}
                onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                  const step =
                    event.key === "ArrowUp"
                      ? -1
                      : event.key === "ArrowDown"
                        ? 1
                        : 0;
                  if (!step) return;
                  event.preventDefault();
                  const at = ids.indexOf(id) + step;
                  if (at < 0 || at >= ids.length) return;
                  reorder(moveCourseBy(ids, id, step));
                  const handles =
                    event.currentTarget
                      .closest("ol")
                      ?.querySelectorAll<HTMLElement>("[data-handle]") ?? [];
                  handles[at]?.focus();
                }}
                data-handle
                className={cn(handleClass, "mt-6")}
              >
                <Handle size={18} weight="bold" aria-hidden="true" />
              </button>
              <Field name={`${path}.${place}`} className="flex-1">
                <ButtonFields
                  button={button}
                  path={`${path}.${place}`}
                  format={format}
                  labelMax={onCard ? LIMITS.cardButtonText : LIMITS.buttonText}
                  codeMax={
                    kind === "limited_time_offer"
                      ? LIMITS.offerCouponCode
                      : LIMITS.couponCode
                  }
                  kindLabel={quick ? "Type" : "Type of action"}
                  kindValue={choiceIdOf(button)}
                  kindOptions={choices.map(
                    (choice) => [choice.id, choice.label] as const,
                  )}
                  onKind={(next) => {
                    const choice = choices.find((item) => item.id === next);
                    if (!choice || next === choiceIdOf(button)) return;
                    replace(place, changeButtonType(button, choice));
                  }}
                  onChange={(next) => replace(place, next)}
                />
              </Field>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                title="Remove"
                onClick={() =>
                  onChange(buttons.filter((_, other) => other !== place))
                }
                className={cn(removeClass, "mt-6")}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** A template's (or one card's) buttons, added from Meta's menu. */
export function ButtonList(props: ButtonListProps) {
  const { buttons, kind, path, onCard = false, onChange } = props;
  const places = buttons.map((_, place) => place);
  const isQuick = (place: number) => buttons[place]!.type === "quick_reply";
  const quick = places.filter(isQuick);
  const actions = places.filter((place) => !isQuick(place));
  const groups = [
    { title: "Quick reply", places: quick },
    {
      title: "Call to action",
      places: actions,
    },
  ]
    .filter((group) => group.places.length)
    // As they stand in the message.
    .sort((a, b) => a.places[0]! - b.places[0]!);

  return (
    <div className="grid min-w-0 gap-4">
      <Field name={path}>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={buttonClassName({
              variant: "quiet",
              className: "cursor-pointer border-none",
            })}
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            Add button
            <CaretDown size={14} weight="fill" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {buttonChoices(buttons, kind, onCard).map((choice) => (
              <DropdownMenuItem
                key={choice.id}
                disabled={choice.reason !== null}
                onClick={() =>
                  onChange(
                    regroupWhatsAppButtons([
                      ...buttons,
                      newButton(choice.type, choice.optOut),
                    ]),
                  )
                }
              >
                <choice.icon aria-hidden="true" />
                <span className="flex-1">{choice.label}</span>
                {choice.reason || choice.note ? (
                  <span className="pl-4 text-[11px] text-(--muted)">
                    {choice.reason ?? choice.note}
                  </span>
                ) : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </Field>
      {groups.map((group) => (
        <ButtonGroup key={group.title} {...props} {...group} />
      ))}
    </div>
  );
}
