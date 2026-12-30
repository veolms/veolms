import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CashfreePaymentGateway,
  DodoPaymentGateway,
  RazorpayPaymentGateway,
} from "@veolms/services";

import { withoutPerson } from "./webhook-person.ts";

const returnUrl = "https://example.test";
const dodo = new DodoPaymentGateway({
  apiKey: "x",
  environment: "test_mode",
  returnUrl,
});
const cashfree = new CashfreePaymentGateway({
  appId: "x",
  secretKey: "x",
  environment: "sandbox",
  returnUrl,
});
const razorpay = new RazorpayPaymentGateway({ keyId: "x", keySecret: "x" });

const person = {
  name: "Maya Rao",
  customer_name: "Maya Rao",
  email: "maya@example.test",
  customer_email: "maya@example.test",
  contact: "+919800000001",
  customer_phone: "9800000001",
};
const at = "2026-12-30T10:00:00Z";

const messages = [
  {
    gateway: dodo,
    payload: {
      type: "payment.succeeded",
      timestamp: at,
      data: {
        payment_id: "pay_1",
        checkout_session_id: "cks_1",
        status: "succeeded",
        total_amount: 1180,
        tax: 180,
        currency: "USD",
        customer: person,
        metadata: {
          veolms_amount: "1000",
          veolms_currency: "USD",
          name: person.name,
        },
      },
    },
  },
  {
    gateway: dodo,
    payload: {
      type: "refund.succeeded",
      timestamp: at,
      data: {
        refund_id: "ref_1",
        payment_id: "pay_1",
        amount: 500,
        currency: "USD",
        is_partial: true,
        status: "succeeded",
        customer: person,
      },
    },
  },
  {
    gateway: cashfree,
    payload: {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      event_time: at,
      data: {
        order: { order_id: "ord_1", order_amount: 999 },
        payment: {
          cf_payment_id: 77,
          payment_status: "SUCCESS",
          payment_amount: 999,
          payment_currency: "INR",
          payment_group: "upi",
          payment_method: { upi: { upi_id: "maya@upi" } },
        },
        customer_details: person,
      },
    },
  },
  {
    gateway: cashfree,
    payload: {
      type: "REFUND_STATUS_WEBHOOK",
      event_time: at,
      data: {
        refund: {
          cf_payment_id: 77,
          refund_id: "ref_1",
          order_id: "ord_1",
          refund_amount: 500,
          refund_currency: "INR",
          refund_status: "SUCCESS",
        },
        customer_details: person,
      },
    },
  },
  {
    gateway: razorpay,
    payload: {
      event: "refund.processed",
      payload: {
        payment: {
          entity: {
            id: "pay_1",
            order_id: "order_1",
            amount: 99900,
            currency: "INR",
            method: "upi",
            vpa: "maya@upi",
            ...person,
          },
        },
        refund: {
          entity: {
            id: "rfnd_1",
            payment_id: "pay_1",
            amount: 50000,
            currency: "INR",
          },
        },
      },
    },
  },
];

for (const { gateway, payload } of messages) {
  const name = "type" in payload ? payload.type : payload.event;
  await test(`${gateway.providerName} ${name}: the person goes, the payment can still be read`, () => {
    const kept = withoutPerson(payload);
    assert.doesNotMatch(JSON.stringify(kept), /maya|9800000001/iu);
    const read = (message: unknown) => {
      const event = gateway.normalizeWebhookEvent(message, "evt_1");
      return {
        type: event.eventType,
        order: event.gatewayOrderId,
        payment: event.gatewayPaymentId,
        refund: event.gatewayRefundId,
        amount: event.amount,
        currency: event.currency,
      };
    };
    assert.deepEqual(read(kept), read(payload));
    assert.ok(read(kept).payment);
    assert.ok(read(kept).amount);
  });
}
