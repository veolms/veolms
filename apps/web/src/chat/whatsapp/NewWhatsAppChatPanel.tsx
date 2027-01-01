import { useState, type FormEvent } from "react";

import { getDefaultCountry } from "../../auth/CountryCodeSelect";
import {
  findCountry,
  toInternationalPhoneNumber,
  validateMobile,
} from "../../auth/identifier";
import { MobileNumberField } from "../../auth/MobileNumberField";
import { Button } from "../../components/Button";
import { useStartWhatsAppChat } from "../../services/whatsapp-chats";
import { ListPanelHeader } from "../ChatControls";

/** "New chat": the number to write to, whether or not they have written. */
export function NewWhatsAppChatPanel({
  onBack,
  onStarted,
}: {
  onBack: () => void;
  onStarted: (chatId: string) => void;
}) {
  const [number, setNumber] = useState({
    countryId: getDefaultCountry().id,
    digits: "",
  });
  const [error, setError] = useState<string | null>(null);
  const start = useStartWhatsAppChat();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (start.isPending) return;
    const country = findCountry(number.countryId) ?? getDefaultCountry();
    const invalid = validateMobile(number.digits, country);
    setError(invalid);
    if (invalid) return;
    start.mutate(toInternationalPhoneNumber(number.digits, country), {
      onSuccess: (chat) => onStarted(chat.id),
      onError: (failure) => setError(failure.message),
    });
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDown={(event) => {
        // The country list closes itself first.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}
    >
      <ListPanelHeader title="New chat" onBack={onBack} />
      <form
        onSubmit={submit}
        noValidate
        className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pt-2 pb-4"
      >
        <MobileNumberField
          id="whatsapp-new-number"
          countryId={number.countryId}
          digits={number.digits}
          onChange={(next) => {
            setNumber(next);
            setError(null);
          }}
          autoFocus
          error={error}
        />
        <Button type="submit" className="h-11!" disabled={start.isPending}>
          Continue
        </Button>
      </form>
    </div>
  );
}
