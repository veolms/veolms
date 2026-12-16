import {
  CHAT_SPEECH_PART_MAX_BYTES,
  chatSpeechQuerySchema,
  chatSpeechResponseSchema,
  chatSpeechStatusResponseSchema,
} from "@veolms/contracts";

import { config } from "../../../config.ts";
import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import {
  chatTags as tags,
  perUser,
  requireChatEnabled,
} from "../shared/chat.http.ts";
import { getChatRuntime } from "../shared/chat.runtime.ts";
import { createSarvamProvider } from "./sarvam.provider.ts";
import { createSpeechController } from "./speech.controller.ts";
import { createSpeechRepository } from "./speech.repository.ts";
import { createSpeechService } from "./speech.service.ts";

const speechRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);
  const runtime = getChatRuntime(app, options.database);
  const service = createSpeechService(
    runtime,
    createSpeechRepository(),
    config.SARVAM_API_KEY ? createSarvamProvider(config.SARVAM_API_KEY) : null,
  );
  const controller = createSpeechController({ service });
  const preHandler = [...signedIn, requireChatEnabled];

  // The browser sends each part as raw WAV bytes.
  app.addContentTypeParser(
    "audio/wav",
    { parseAs: "buffer", bodyLimit: CHAT_SPEECH_PART_MAX_BYTES },
    (_request, body, done) => done(null, body),
  );

  app.get(
    "/chat/speech-to-text",
    {
      preHandler,
      schema: {
        operationId: "getChatSpeechStatus",
        tags,
        summary: "Whether you can use Speak to text, and minutes left today",
        response: {
          200: jsonResponse(
            "Speak to text status",
            chatSpeechStatusResponseSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.status,
  );

  app.post(
    "/chat/speech-to-text",
    {
      bodyLimit: CHAT_SPEECH_PART_MAX_BYTES,
      config: { rateLimit: perUser(120, "10 minutes") },
      preHandler,
      schema: {
        operationId: "convertChatSpeech",
        tags,
        summary: "Turn one part of a recording into text (staff only)",
        description:
          "Body: `audio/wav`, PCM mono 16-bit, at most 29 s. `output`: en (English), hi (Hindi, Devanagari) or hinglish (Hindi written in English letters, e.g. “tum kya kar rahe ho”). The audio is not stored.",
        querystring: chatSpeechQuerySchema,
        response: {
          200: jsonResponse("The text", chatSpeechResponseSchema),
          400: errorResponse("Not a usable recording, or a part too long"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Turned off, or not staff"),
          429: errorResponse("Daily minutes used, or too many requests"),
          503: errorResponse("The speech service is not answering"),
        },
      },
    },
    controller.convert,
  );
};

export default speechRoutes;
