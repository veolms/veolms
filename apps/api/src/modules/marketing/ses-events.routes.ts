import { z } from "zod";

import { config } from "../../config.ts";
import { AppError, errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { emailEventWriter } from "./email-events.ts";
import { createSnsReader, readSesEvent, readSnsMessage } from "./ses-events.ts";

/** Where Amazon tells us an email was delivered, bounced or hit spam. */
const sesEventsRoutes: RoutePlugin = async (app, options) => {
  const topicArn = config.EMAIL_SES_TOPIC_ARN;
  const reader = topicArn ? createSnsReader({ topicArn }) : null;
  const events = emailEventWriter(app, options.database);

  app.post(
    "/email/events/ses",
    {
      schema: {
        operationId: "receiveSesEvent",
        tags: ["Marketing"],
        summary: "Amazon SES delivery reports, through an SNS topic",
        response: {
          200: jsonResponse(
            "Received.",
            z.object({ received: z.literal(true) }),
          ),
          400: errorResponse("Not an SNS message"),
          401: errorResponse("Not signed by Amazon for our topic"),
          503: errorResponse("Not set up"),
        },
      },
    },
    async (request) => {
      if (!reader) {
        throw new AppError(
          503,
          "SES_EVENTS_NOT_CONFIGURED",
          "Email reports are not set up.",
        );
      }
      // Amazon sends JSON labelled as plain text.
      const message = readSnsMessage(request.body);
      if (!message) {
        throw new AppError(400, "INVALID_PAYLOAD", "Invalid payload.");
      }
      if (!(await reader.isGenuine(message))) {
        throw new AppError(401, "INVALID_SIGNATURE", "Invalid signature.");
      }
      if (message.Type === "SubscriptionConfirmation") {
        if (!(await reader.confirm(message))) {
          throw new AppError(
            503,
            "SES_EVENTS_NOT_CONFIRMED",
            "The topic could not be confirmed.",
          );
        }
        request.log.info({ topicArn }, "Email reports are on");
      } else if (message.Type === "Notification") {
        const event = readSesEvent(message.Message);
        // Amazon sends it again when this fails, so it waits to be saved.
        if (event) await events.save(event);
      }
      return { received: true as const };
    },
  );
};

export default sesEventsRoutes;
