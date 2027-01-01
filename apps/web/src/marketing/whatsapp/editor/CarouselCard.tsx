import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  type WhatsAppButton,
  type WhatsAppCard,
} from "@veolms/contracts";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { DotsSixVerticalIcon as Handle } from "@phosphor-icons/react/DotsSixVertical";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { VideoIcon as Video } from "@phosphor-icons/react/Video";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useContext, useState } from "react";

import { Button } from "../../../components/Button";
import { moveCourseBy } from "../../../courses/reorder/courseOrder";
import { reorderKeptFiles } from "../../../lib/autosync/keptFiles";
import { useCourseDragOrder } from "../../../courses/reorder/useCourseDragOrder";
import { cn } from "../../../lib/utils";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { languageName } from "../whatsappHelpers";
import { EditorCard, FieldLabel } from "../../marketingUi";
import { BodyField } from "./BodyField";
import { ButtonList, handleClass } from "./ButtonList";
import type { DraftCardProps } from "./ContentCard";
import { HeaderMediaField } from "./HeaderMediaField";
import { TemplateSlotsContext } from "./mediaSlots";
import { Field, ProblemsContext } from "./problems";
import {
  emptyCard,
  emptyHeader,
  newButton,
  samplesForCards,
} from "./templateDraft";
import { VariableSamples } from "./VariableSamples";

/** The same buttons, in the same order, on every card; words stay its own. */
function alignButtons(
  card: WhatsAppCard,
  shape: readonly WhatsAppButton[],
): WhatsAppCard {
  const spare = [...card.buttons];
  return {
    ...card,
    buttons: shape.map((like) => {
      const found = spare.findIndex((button) => button.type === like.type);
      return found < 0 ? newButton(like.type) : spare.splice(found, 1)[0]!;
    }),
  };
}

/** The small square before a card's name: its file, or what goes there. */
function Thumbnail({ card }: { card: WhatsAppCard }) {
  const { header } = card;
  if (header.type === "image" && header.url) {
    return (
      <img
        src={header.url}
        alt=""
        className="size-8 shrink-0 rounded-md object-cover"
      />
    );
  }
  const has = "url" in header && Boolean(header.url || header.mediaId);
  const Icon = !has ? Plus : header.type === "video" ? Video : ImageIcon;
  return (
    <span
      aria-hidden="true"
      className="grid size-8 shrink-0 place-items-center rounded-md bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text)"
    >
      <Icon size={16} weight={has ? "fill" : "bold"} />
    </span>
  );
}

function CardFields({
  draft,
  index,
  onChange,
  onRemove,
}: DraftCardProps & { index: number; onRemove: () => void }) {
  const cards = draft.cards;
  const card = cards[index]!;
  const header =
    card.header.type === "image" || card.header.type === "video"
      ? card.header
      : null;
  const patch = (changes: Partial<WhatsAppCard>) =>
    onChange({
      cards: cards.map((item, other) =>
        other === index ? { ...item, ...changes } : item,
      ),
    });
  const id = `whatsapp-card-${index}`;
  return (
    <div className="grid min-w-0 gap-4 p-3 sm:p-4">
      <div>
        <FieldLabel htmlFor={`${id}-media`}>Media type</FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect<"image" | "video">
            id={`${id}-media`}
            value={header?.type ?? "image"}
            onValueChange={(type) =>
              onChange({
                cards: cards.map((item) => ({
                  ...item,
                  header: emptyHeader(type),
                })),
              })
            }
            options={[
              ["image", "Image"],
              ["video", "Video"],
            ]}
            ariaLabel="Media type"
            triggerClassName={selectTriggerClass}
          />
        </div>
        {header ? (
          <Field name={`cards.${index}.header`} className="mt-3">
            {(field) => (
              <HeaderMediaField
                key={header.type}
                id={`${id}-file`}
                slot={`card:${index}`}
                header={header}
                field={field}
                onChange={(next) => patch({ header: next })}
              />
            )}
          </Field>
        ) : null}
      </div>
      <BodyField
        id={`${id}-body`}
        name={`cards.${index}.body`}
        label="Body text"
        placeholder={`Card text in ${languageName(draft.language)}`}
        value={card.body}
        max={LIMITS.cardBody}
        format={draft.parameterFormat}
        rows={3}
        onChange={(body) => patch({ body })}
      />
      <VariableSamples draft={draft} onChange={onChange} card={index} />
      <div>
        <h3 className="mt-0 mb-2 text-[13px] font-semibold text-(--text)">
          Buttons
        </h3>
        <ButtonList
          onCard
          kind={draft.kind}
          path={`cards.${index}.buttons`}
          buttons={card.buttons}
          onChange={(buttons) =>
            onChange({
              cards: cards.map((item, other) =>
                other === index
                  ? { ...item, buttons }
                  : alignButtons(item, buttons),
              ),
            })
          }
        />
      </div>
      <Button
        variant="quiet"
        className="justify-self-start"
        disabled={cards.length <= LIMITS.cardsMin}
        onClick={onRemove}
      >
        <Trash size={16} aria-hidden="true" />
        Remove card
      </Button>
    </div>
  );
}

/** The cards one under another; one is open at a time, as in Meta. */
export function CarouselCard({
  draft,
  onChange,
  active,
  onActive,
}: DraftCardProps & {
  /** The open card, or null. */
  active: number | null;
  onActive: (index: number | null) => void;
}) {
  const cards = draft.cards;
  const [handleId, setHandleId] = useState<string | null>(null);
  const { problems, showAll } = useContext(ProblemsContext);
  const slots = useContext(TemplateSlotsContext);
  /** Counts reorders: the open card's fields then start afresh. */
  const [arrangements, setArrangements] = useState(0);
  const ids = cards.map((_, place) => `card:${place}`);
  const placeOf = (id: string) => ids.indexOf(id);
  const drag = useCourseDragOrder(ids, (order) => arrange(order.map(placeOf)));

  /** Puts the cards in `order` (old places), with their examples. */
  function arrange(order: number[]) {
    // A file still uploading goes with its card.
    void reorderKeptFiles(
      (place) => `${slots}card:${place}`,
      cards.length,
      order,
    );
    setArrangements((count) => count + 1);
    onChange({
      cards: order.map((place) => cards[place]!),
      samples: samplesForCards(draft.samples, order),
    });
    if (active !== null) {
      const place = order.indexOf(active);
      onActive(place < 0 ? null : place);
    }
  }
  const unfinished = (place: number) =>
    showAll &&
    problems.some(
      ({ field, severity }) =>
        severity === "error" &&
        (field.startsWith(`cards.${place}.`) ||
          field.startsWith(`samples.card.${place}.`)),
    );

  return (
    <EditorCard
      title="Cards"
      description={`${cards.length} of ${LIMITS.cardsMax}. All have the same media type and buttons.`}
    >
      <Field name="cards" className="grid min-w-0 gap-2">
        <ol className="m-0 grid list-none gap-1 p-0">
          {drag.order.map((id) => {
            const place = placeOf(id);
            const card = cards[place];
            if (!card) return null;
            const open = place === active;
            const name = `Card ${place + 1}`;
            const handlers = drag.handlersFor(id, name);
            return (
              <li
                key={id}
                draggable={handleId === id}
                {...handlers}
                onDragStart={(event) => {
                  // Not when one of the card's own buttons is dragged.
                  if (handleId === id) handlers.onDragStart(event);
                }}
                onDragEnd={() => {
                  handlers.onDragEnd();
                  setHandleId(null);
                }}
                data-course-drop-id={id}
                className={cn(
                  "min-w-0 rounded-xl border border-solid",
                  open ? "border-(--accent)/40" : "border-transparent",
                  drag.draggedId === id && "opacity-60",
                )}
              >
                <div
                  className={cn(
                    "flex items-center gap-1 pl-1",
                    open
                      ? "rounded-t-[11px] bg-(--accent)/12"
                      : "rounded-xl hover:bg-(--hover)",
                  )}
                >
                  <button
                    type="button"
                    data-handle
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
                    onKeyDown={(event) => {
                      const step =
                        event.key === "ArrowUp"
                          ? -1
                          : event.key === "ArrowDown"
                            ? 1
                            : 0;
                      const at = place + step;
                      if (!step || at < 0 || at >= ids.length) return;
                      event.preventDefault();
                      arrange(moveCourseBy(ids, id, step).map(placeOf));
                      event.currentTarget
                        .closest("ol")
                        ?.querySelectorAll<HTMLElement>(
                          ":scope > li > div > [data-handle]",
                        )
                        [at]?.focus();
                    }}
                    className={handleClass}
                  >
                    <Handle size={18} weight="bold" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => onActive(open ? null : place)}
                    className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg border-none bg-transparent py-1 pr-3 pl-1 text-left text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
                  >
                    <Thumbnail card={card} />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {name}
                      {unfinished(place) ? (
                        <span className="ml-2 inline-flex items-center gap-1 text-[12px] text-rose-500">
                          <WarningCircle
                            size={14}
                            weight="fill"
                            aria-hidden="true"
                          />
                          Not finished
                        </span>
                      ) : null}
                    </span>
                    <CaretDown
                      size={16}
                      aria-hidden="true"
                      className={cn(
                        "shrink-0 transition-transform motion-reduce:transition-none",
                        open && "rotate-180",
                      )}
                    />
                  </button>
                </div>
                {open ? (
                  <CardFields
                    key={arrangements}
                    draft={draft}
                    index={place}
                    onChange={onChange}
                    onRemove={() => {
                      arrange(
                        cards
                          .map((_, other) => other)
                          .filter((other) => other !== place),
                      );
                    }}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
        <Button
          variant="quiet"
          className="justify-self-start"
          disabled={cards.length >= LIMITS.cardsMax}
          onClick={() => {
            onChange({ cards: [...cards, emptyCard(cards[0])] });
            onActive(cards.length);
          }}
        >
          <Plus size={16} weight="bold" aria-hidden="true" />
          Add card
        </Button>
      </Field>
    </EditorCard>
  );
}
