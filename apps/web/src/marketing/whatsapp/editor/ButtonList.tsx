import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  regroupWhatsAppButtons,
  type WhatsAppButton,
  type WhatsAppParameterFormat,
  type WhatsAppTemplateKind,
} from "@veolms/contracts";
import { ArrowDownIcon as ArrowDown } from "@phosphor-icons/react/ArrowDown";
import { ArrowUpIcon as ArrowUp } from "@phosphor-icons/react/ArrowUp";
import { DotsSixVerticalIcon as Handle } from "@phosphor-icons/react/DotsSixVertical";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState } from "react";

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
import { BUTTON_TYPE_LABELS, buttonChoices } from "./buttonChoices";
import { ButtonFields } from "./ButtonFields";
import { Field } from "./problems";
import { newButton } from "./templateDraft";

const iconButtonClass =
  "grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-30 sm:size-9";

/**
 * A template's (or one card's) buttons: added from a menu, reordered by
 * dragging the handle or with the arrows.
 */
export function ButtonList({
  buttons,
  kind,
  format,
  path,
  onCard = false,
  onChange,
}: {
  buttons: readonly WhatsAppButton[];
  kind: WhatsAppTemplateKind;
  format: WhatsAppParameterFormat;
  /** "buttons" or "cards.1.buttons". */
  path: string;
  onCard?: boolean;
  onChange: (buttons: WhatsAppButton[]) => void;
}) {
  const [handleId, setHandleId] = useState<string | null>(null);
  const ids = buttons.map((_, index) => `${path}:${index}`);
  const at = (id: string) => buttons[ids.indexOf(id)]!;
  const reorder = (order: string[]) =>
    onChange(regroupWhatsAppButtons(order.map(at)));
  const drag = useCourseDragOrder(ids, reorder);
  const choices = buttonChoices(buttons, kind, onCard);
  const groups = [...new Set(choices.map((choice) => choice.group))];

  return (
    <div className="grid min-w-0 gap-3">
      {buttons.length ? (
        <ol className="m-0 grid list-none gap-3 p-0">
          {drag.order.map((id, position) => {
            const button = at(id);
            if (!button) return null;
            const index = ids.indexOf(id);
            const handlers = drag.handlersFor(
              id,
              BUTTON_TYPE_LABELS[button.type],
            );
            const name = `Button ${position + 1}`;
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
                  "grid min-w-0 gap-3 rounded-xl border p-3",
                  drag.draggedId === id
                    ? "border-(--accent)/60 opacity-60"
                    : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]",
                )}
              >
                <div className="flex min-w-0 items-center gap-1">
                  <span
                    aria-hidden="true"
                    title="Drag to reorder"
                    onPointerEnter={() => setHandleId(id)}
                    onPointerDown={(event) => {
                      setHandleId(id);
                      drag.pointerHandlersFor(id).onPointerDown(event);
                    }}
                    onPointerLeave={() => {
                      if (!drag.draggedId) setHandleId(null);
                    }}
                    className="grid h-10 w-8 shrink-0 cursor-grab touch-none place-items-center text-(--muted) select-none active:cursor-grabbing"
                  >
                    <Handle size={18} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-(--text)">
                    {button.type === "quick_reply" && button.optOut
                      ? "Marketing opt-out"
                      : BUTTON_TYPE_LABELS[button.type]}
                  </span>
                  <button
                    type="button"
                    aria-label={`Move ${name} up`}
                    disabled={position === 0}
                    onClick={() => reorder(moveCourseBy(ids, id, -1))}
                    className={iconButtonClass}
                  >
                    <ArrowUp size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${name} down`}
                    disabled={position === buttons.length - 1}
                    onClick={() => reorder(moveCourseBy(ids, id, 1))}
                    className={iconButtonClass}
                  >
                    <ArrowDown size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    onClick={() =>
                      onChange(buttons.filter((_, other) => other !== index))
                    }
                    className={cn(
                      iconButtonClass,
                      "hover:bg-rose-500/10 hover:text-rose-500",
                    )}
                  >
                    <Trash size={16} />
                  </button>
                </div>
                <Field name={`${path}.${index}`} className="grid gap-3">
                  <ButtonFields
                    button={button}
                    path={`${path}.${index}`}
                    format={format}
                    labelMax={
                      onCard ? LIMITS.cardButtonText : LIMITS.buttonText
                    }
                    codeMax={
                      kind === "limited_time_offer"
                        ? LIMITS.offerCouponCode
                        : LIMITS.couponCode
                    }
                    onChange={(next) =>
                      onChange(
                        buttons.map((item, other) =>
                          other === index ? next : item,
                        ),
                      )
                    }
                  />
                </Field>
              </li>
            );
          })}
        </ol>
      ) : null}
      <Field name={path}>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(
              buttonClassName({ variant: "helper" }),
              "cursor-pointer border-none",
            )}
          >
            <Plus size={16} weight="bold" />
            Add button
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {groups.map((group) => (
              <div key={group} role="group" aria-label={group}>
                <p className="m-0 px-2.5 pt-2 pb-1 text-[11px] font-bold text-(--muted) uppercase">
                  {group}
                </p>
                {choices
                  .filter((choice) => choice.group === group)
                  .map((choice) => (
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
                      className="justify-between gap-4"
                    >
                      <span>{choice.label}</span>
                      <span className="text-[11px] text-(--muted)">
                        {choice.reason ?? choice.note}
                      </span>
                    </DropdownMenuItem>
                  ))}
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </Field>
      {!onCard && buttons.length > 3 ? (
        <p className="m-0 text-[12px] text-(--muted)">
          If you add more than three buttons, they appear in a list.
        </p>
      ) : null}
    </div>
  );
}
