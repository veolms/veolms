import { CHAT_SPEECH_MAX_SECONDS } from "@veolms/contracts";
import { useCallback, useEffect, useRef, useState } from "react";

import { getApiError } from "../lib/api-error";
import { useChatSpeechStatus, useConvertSpeech } from "../services/chat";
import { setChatPrefs, useChatPrefs } from "../store/chatPrefs.store";
import { speechParts } from "./speechAudio";
import { useVoiceRecorder } from "./useVoiceRecorder";

/**
 * The words that fit in `room` characters, cut at the end of a sentence
 * (or else a word), and the rest.
 */
export function fitSpeech(said: string, room: number) {
  if (said.length <= room) return { fits: said, rest: "" };
  const head = said.slice(0, Math.max(0, room));
  const sentence = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("? "),
    head.lastIndexOf("! "),
    head.lastIndexOf("। "),
  );
  const cut =
    sentence >= room * 0.5
      ? sentence + 1
      : head.lastIndexOf(" ") > 0
        ? head.lastIndexOf(" ")
        : head.length;
  return {
    fits: said.slice(0, cut).trimEnd(),
    rest: said.slice(cut).trimStart(),
  };
}

/**
 * Speak to text (staff only): record, then the words come back as text in
 * the chosen language (English, Hindi or Hinglish) for the message box.
 * Nothing is sent by itself and no audio is kept anywhere.
 *
 * Phases: idle → recording → converting → idle (text handed to onText).
 */
export function useSpeakToText({
  enabled,
  onText,
  onError,
}: {
  enabled: boolean;
  onText: (text: string) => void;
  onError: (message: string) => void;
}) {
  const status = useChatSpeechStatus(enabled);
  const available = enabled && status.data?.available === true;
  const secondsLeft = status.data?.secondsLeftToday ?? 0;
  const maxSeconds = Math.max(
    1,
    Math.min(status.data?.maxSeconds ?? CHAT_SPEECH_MAX_SECONDS, secondsLeft),
  );
  const output = useChatPrefs().speechOutput;
  const convert = useConvertSpeech();
  const [converting, setConverting] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const finishRef = useRef<() => void>(() => {});
  const recorder = useVoiceRecorder({
    maxSeconds,
    // At the limit the recording is kept and converted, not thrown away.
    onLimit: () => finishRef.current(),
  });

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const start = useCallback(async () => {
    if (secondsLeft <= 0) {
      onError("You've used today's Speak to text minutes.");
      return;
    }
    const problem = await recorder.start();
    if (problem) onError(problem);
  }, [onError, recorder, secondsLeft]);

  const finish = useCallback(async () => {
    const recording = await recorder.stop();
    if (!recording) return; // cancelled, or under a moment long
    const controller = new AbortController();
    abortRef.current = controller;
    setConverting(true);
    try {
      let parts: Blob[];
      try {
        parts = await speechParts(recording.blob);
      } catch {
        onError("Couldn't read the recording. Please try again.");
        return;
      }
      if (parts.length === 0) {
        onError("Didn't hear anything. Check your microphone and try again.");
        return;
      }
      const text = await convert.mutateAsync({
        parts,
        output,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!text) {
        onError("Couldn't make out any words. Please try again.");
        return;
      }
      onText(text);
    } catch (error) {
      if (controller.signal.aborted) return;
      const problem = getApiError(error);
      onError(
        problem.status < 500 && problem.code.startsWith("CHAT_SPEECH_")
          ? problem.message
          : "Couldn't turn your voice into text. Please try again.",
      );
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setConverting(false);
    }
  }, [convert, onError, onText, output, recorder]);
  finishRef.current = () => void finish();

  const cancel = useCallback(() => {
    // Also calls off one that is still starting.
    recorder.cancel();
    abortRef.current?.abort();
    abortRef.current = null;
    setConverting(false);
  }, [recorder]);

  return {
    available,
    secondsLeft,
    maxSeconds,
    output,
    setOutput: (next: typeof output) => setChatPrefs({ speechOutput: next }),
    phase: converting
      ? ("converting" as const)
      : recorder.state === "recording"
        ? ("recording" as const)
        : ("idle" as const),
    starting: recorder.starting,
    elapsedMs: recorder.elapsedMs,
    levels: recorder.levels,
    start,
    finish,
    cancel,
  };
}

export type SpeakToText = ReturnType<typeof useSpeakToText>;
