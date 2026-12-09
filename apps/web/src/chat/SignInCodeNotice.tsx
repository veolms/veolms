import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";

/**
 * A TA account's sign-in code in the notices chat, laid out like WhatsApp's
 * verification-code messages: the code in bold, the safety line, the expiry
 * in small print, and a "Copy code" button under a thin line. The server
 * writes the message (ta-sign-in.service.ts codeMessage); once the code is
 * used or replaced it edits the text, which then no longer matches and
 * shows as a plain message with no button.
 */
export interface SignInCode {
  code: string;
  email: string;
  minutes: number;
}

const CODE_MESSAGE =
  /^(\d{4,8}) is your sign-in code for (.+?)\. For your security, do not share this code\.\n\nThis code expires in (\d+) minutes\.$/u;

export function parseSignInCode(body: string | null): SignInCode | null {
  const match = body ? CODE_MESSAGE.exec(body) : null;
  if (!match) return null;
  return { code: match[1]!, email: match[2]!, minutes: Number(match[3]) };
}

/** The message text; the bubble's time follows it. */
export function SignInCodeText({ notice }: { notice: SignInCode }) {
  return (
    <div className="px-0.5 break-words">
      <p className="m-0">
        <strong className="font-bold tracking-wide">{notice.code}</strong> is
        your sign-in code for {notice.email}. For your security, do not share
        this code.
      </p>
      <p className="m-0 mt-1.5 text-[0.8rem] text-(--muted)">
        This code expires in {notice.minutes} minutes.
      </p>
    </div>
  );
}

/** Below the time, across the whole bubble, as in WhatsApp. */
export function CopyCodeButton({ onCopy }: { onCopy: () => void }) {
  return (
    <button
      type="button"
      onClick={onCopy}
      className="-mx-2 -mb-1 mt-2 flex rounded-b-lg w-[calc(100%+1rem)] cursor-pointer items-center justify-center gap-2 border-0 border-t border-solid border-(--chat-line) bg-transparent px-3 py-2.5 text-[0.92rem] font-semibold text-(--accent-ink) [clear:both] hover:bg-(--hover)"
    >
      <Copy size={17} weight="bold" aria-hidden="true" />
      Copy code
    </button>
  );
}
