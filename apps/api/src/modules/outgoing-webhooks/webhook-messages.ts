import crypto from "node:crypto";

import {
  webhookExampleData,
  webhookMessageSchema,
  type WebhookData,
  type WebhookEventType,
} from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

import { config } from "../../config.ts";
import { createAcademyBrandService } from "../academy/academy-brand.service.ts";

export interface WebhookAcademy {
  name: string;
  /** The site's address, without a slash at the end. */
  url: string;
}

export async function readAcademy(
  database: DatabaseExecutor,
): Promise<WebhookAcademy> {
  const brand = await createAcademyBrandService({ database }).readBrand();
  return { name: brand.name, url: new URL(config.WEB_URL).origin };
}

/** The id a receiver sees: the same on every retry and resend. */
export function publicEventId(eventId: string): string {
  return `evt_${eventId.replaceAll("-", "")}`;
}

/** The text that is sent. Refuses anything the contract does not promise. */
export function buildMessage<Type extends WebhookEventType>(input: {
  eventId: string;
  type: Type;
  version: number;
  occurredAt: Date;
  isTest: boolean;
  academy: WebhookAcademy;
  data: WebhookData[Type];
}): string {
  return JSON.stringify(
    webhookMessageSchema.parse({
      id: publicEventId(input.eventId),
      type: input.type,
      version: input.version,
      occurredAt: input.occurredAt.toISOString(),
      test: input.isTest,
      academy: input.academy,
      data: input.data,
    }),
  );
}

export function exampleMessage(
  type: WebhookEventType,
  academy: WebhookAcademy,
  now: Date,
): { eventId: string; body: string; bodyWithoutContacts: string } {
  const eventId = crypto.randomUUID();
  const data = webhookExampleData(academy.url)[type];
  const build = (user: typeof data.user) =>
    buildMessage({
      eventId,
      type,
      version: 1,
      occurredAt: now,
      isTest: true,
      academy,
      data: { ...data, user } as WebhookData[typeof type],
    });
  return {
    eventId,
    body: build(data.user),
    bodyWithoutContacts: build({ ...data.user, email: null, phone: null }),
  };
}
