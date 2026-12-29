import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { XIcon as X } from "@phosphor-icons/react/X";

import { Button } from "../../components/Button";
import { useCopiedText } from "../../settings/links/LinkBadges";
import { linkIconButtonClass } from "../../settings/links/linkStyles";

/** A secret just made, the one time it can be read. */
export function NewWebhookSecret({
  secret,
  onClose,
}: {
  secret: string;
  onClose: () => void;
}) {
  const { copied, copy } = useCopiedText();
  return (
    <section
      aria-label="Secret"
      className="rounded-xl border border-(--border) bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] p-4"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-sm font-semibold text-(--text)">
            Copy the secret now
          </h3>
          <p className="mt-1 text-xs leading-5 text-(--muted)">
            It is shown only this once. Zapier, Pabbly Connect and Make work
            without it; a developer can use it to check that messages really
            come from you.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Hide the secret"
          title="Hide"
          className={`${linkIconButtonClass} -mt-1 -mr-1 shrink-0`}
        >
          <X size={16} weight="bold" />
        </button>
      </div>
      <p className="mt-3 mb-0 font-mono text-xs break-all text-(--text)">
        {secret}
      </p>
      <Button
        variant="quiet"
        className="mt-3 h-10 gap-1.5 rounded-[10px] px-4 text-sm font-semibold"
        onClick={() => void copy("secret", secret)}
      >
        {copied ? (
          <Check size={16} weight="bold" aria-hidden />
        ) : (
          <Copy size={16} weight="bold" aria-hidden />
        )}
        {copied ? "Copied" : "Copy secret"}
      </Button>
    </section>
  );
}
