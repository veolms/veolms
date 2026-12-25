import { useEffect, useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";

export function CouponCopyButton({
  code,
  setNotice,
}: {
  code: string;
  setNotice?: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setNotice?.(`Copied ${code}.`);
    } catch {
      setNotice?.(`${code} could not be copied.`);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={`Copy ${code}`}
      title="Copy code"
      className="relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) pointer-coarse:after:absolute pointer-coarse:after:-inset-1"
    >
      {copied ? (
        <Check size={16} weight="bold" className="text-emerald-500" />
      ) : (
        <Copy size={16} weight="bold" />
      )}
    </button>
  );
}
