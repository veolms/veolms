import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";

import { Button } from "../../components/Button";
import { Notice } from "../../components/lesson-editor/Notice";
import { WHATSAPP_STOP_KEPT_SENTENCE } from "../../legal/whatsappStopSentence";
import { useCopiedText } from "../../settings/links/LinkBadges";

/**
 * For a saved Privacy or Delete account page without the sentence about
 * the kept WhatsApp stop: the sentence, to copy into the text. The saved
 * text is the academy's own and is never changed here.
 */
export function WhatsAppSentenceHint() {
  const { copied, copy } = useCopiedText();
  return (
    <Notice title="One sentence is missing in your text">
      <p className="m-0">
        After an account is deleted, we still remember a stop of WhatsApp
        offers, so that the person gets no offers again. This page should say
        so. Copy this sentence into your text below and save. If your text has
        an older sentence about stopped WhatsApp offers, replace it with this
        one:
      </p>
      <p className="mt-2 mb-0 font-medium text-(--text)">
        {WHATSAPP_STOP_KEPT_SENTENCE}
      </p>
      <Button
        variant="quiet"
        className="mt-2.5 h-10 gap-1.5 rounded-[10px] px-4 text-sm font-semibold"
        onClick={() => void copy("sentence", WHATSAPP_STOP_KEPT_SENTENCE)}
      >
        {copied ? (
          <Check size={16} weight="bold" aria-hidden />
        ) : (
          <Copy size={16} weight="bold" aria-hidden />
        )}
        {copied ? "Copied" : "Copy sentence"}
      </Button>
    </Notice>
  );
}
