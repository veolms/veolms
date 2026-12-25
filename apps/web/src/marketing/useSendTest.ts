import { useState } from "react";

import { getApiError } from "../lib/api-error";
import { useSendMarketingTest } from "../services/marketing";

/** "Send me a test": saves what is on screen first, then says what happened. */
export function useSendTest(emailId: string, save: () => Promise<unknown>) {
  const test = useSendMarketingTest();
  const [message, setMessage] = useState<string | null>(null);
  async function send() {
    setMessage(null);
    try {
      await save();
      const { sentTo } = await test.mutateAsync(emailId);
      setMessage(`Test sent to ${sentTo}.`);
    } catch (error) {
      setMessage(getApiError(error).message);
    }
  }
  return { send: () => void send(), isPending: test.isPending, message };
}
