import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  type WhatsAppButton,
  type WhatsAppCard,
} from "@veolms/contracts";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";

import { Button } from "../../../components/Button";
import { FilterChips } from "../../../components/FilterChips";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { EditorCard, FieldLabel } from "../whatsappUi";
import { BodyField } from "./BodyField";
import { ButtonList } from "./ButtonList";
import type { DraftCardProps } from "./ContentCard";
import { HeaderMediaField } from "./HeaderMediaField";
import { Field } from "./problems";
import {
  emptyCard,
  emptyHeader,
  newButton,
  samplesForCards,
} from "./templateDraft";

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

export function CarouselCard({
  draft,
  onChange,
  active,
  onActive,
}: DraftCardProps & { active: number; onActive: (index: number) => void }) {
  const cards = draft.cards;
  const index = Math.min(active, Math.max(0, cards.length - 1));
  const card = cards[index];
  if (!card) return null;
  const header =
    card.header.type === "image" || card.header.type === "video"
      ? card.header
      : null;
  const setCards = (next: WhatsAppCard[]) => onChange({ cards: next });
  const patch = (changes: Partial<WhatsAppCard>) =>
    setCards(
      cards.map((item, other) =>
        other === index ? { ...item, ...changes } : item,
      ),
    );

  /** Puts the cards in `order` (old places), with their examples. */
  function arrange(order: number[]) {
    onChange({
      cards: order.map((place) => cards[place]!),
      samples: samplesForCards(draft.samples, order),
    });
  }
  const places = cards.map((_, place) => place);

  function move(to: number) {
    const order = [...places];
    order.splice(to, 0, ...order.splice(index, 1));
    arrange(order);
    onActive(to);
  }

  return (
    <EditorCard
      title="Carousel cards"
      description="2 to 10 cards. Every card has the same parts: changing the kind of file or the buttons changes all of them."
    >
      <Field name="cards" className="grid min-w-0 gap-2">
        <FilterChips
          ariaLabel="Cards"
          items={cards.map((_, other) => ({
            id: String(other),
            label: `Card ${other + 1}`,
          }))}
          value={String(index)}
          onChange={(id) => onActive(Number(id))}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="helper"
            disabled={cards.length >= LIMITS.cardsMax}
            onClick={() => {
              setCards([...cards, emptyCard(cards[0])]);
              onActive(cards.length);
            }}
          >
            <Plus size={16} weight="bold" />
            Add card
          </Button>
          <Button
            variant="quiet"
            className="w-10 px-0!"
            aria-label="Move card left"
            disabled={index === 0}
            onClick={() => move(index - 1)}
          >
            <ArrowLeft size={16} />
          </Button>
          <Button
            variant="quiet"
            className="w-10 px-0!"
            aria-label="Move card right"
            disabled={index === cards.length - 1}
            onClick={() => move(index + 1)}
          >
            <ArrowRight size={16} />
          </Button>
          <Button
            variant="quiet"
            disabled={cards.length <= LIMITS.cardsMin}
            onClick={() => {
              arrange(places.filter((place) => place !== index));
              onActive(Math.max(0, index - 1));
            }}
          >
            <Trash size={16} />
            Remove card
          </Button>
        </div>
      </Field>

      <div key={index} className="grid min-w-0 gap-4">
        <div>
          <FieldLabel htmlFor="whatsapp-card-file-kind">
            Header of every card
          </FieldLabel>
          <div className={`${fieldClass} flex w-full items-center sm:max-w-60`}>
            <ThemedSelect<"image" | "video">
              id="whatsapp-card-file-kind"
              value={header?.type ?? "image"}
              onValueChange={(type) =>
                setCards(
                  cards.map((item) => ({ ...item, header: emptyHeader(type) })),
                )
              }
              options={[
                ["image", "Image"],
                ["video", "Video"],
              ]}
              ariaLabel="Header of every card"
              triggerClassName={selectTriggerClass}
            />
          </div>
        </div>
        {header ? (
          <Field name={`cards.${index}.header`}>
            {(field) => (
              <HeaderMediaField
                key={`${index}:${header.type}`}
                id="whatsapp-card-file"
                header={header}
                field={field}
                onChange={(next) => patch({ header: next })}
              />
            )}
          </Field>
        ) : null}
        <BodyField
          id="whatsapp-card-body"
          name={`cards.${index}.body`}
          label={`Card ${index + 1} text`}
          value={card.body}
          max={LIMITS.cardBody}
          format={draft.parameterFormat}
          rows={3}
          onChange={(body) => patch({ body })}
        />
        <ButtonList
          onCard
          kind={draft.kind}
          format={draft.parameterFormat}
          path={`cards.${index}.buttons`}
          buttons={card.buttons}
          onChange={(buttons) =>
            setCards(
              cards.map((item, other) =>
                other === index
                  ? { ...item, buttons }
                  : alignButtons(item, buttons),
              ),
            )
          }
        />
      </div>
    </EditorCard>
  );
}
