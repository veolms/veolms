import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { campaignDestination, hasOffer } from "./links.campaign.ts";
import { redirectStatusOf } from "./links.rules.ts";

const plain = {
  id: "0f8b6f0e-1c57-4f3a-9d53-2b9a6f1d7c11",
  path: "/go/node",
  destination: "/courses/node/overview",
  name: null,
  channel: null,
  utm_source: null,
  utm_medium: null,
  utm_campaign: null,
  utm_content: null,
  coupon_id: null,
  celebration: null,
  offer_title: null,
  offer_message: null,
};

const queryOf = (destination: string) =>
  Object.fromEntries(new URL(destination, "https://site.invalid").searchParams);

void describe("campaign links", () => {
  void it("a link without campaign fields is left as it is", () => {
    assert.equal(campaignDestination(plain), plain.destination);
    assert.equal(
      campaignDestination({ ...plain, celebration: "none" }),
      plain.destination,
    );
  });

  void it("another site's address is never changed", () => {
    const destination = "https://example.com/a?b=1";
    assert.equal(
      campaignDestination({ ...plain, destination, channel: "youtube" }),
      destination,
    );
  });

  void it("a channel fills in the UTM tags", () => {
    assert.deepEqual(
      queryOf(campaignDestination({ ...plain, channel: "youtube" })),
      {
        utm_source: "youtube",
        utm_medium: "video",
        utm_campaign: "go-node",
        vl: plain.id,
      },
    );
    assert.equal(
      queryOf(
        campaignDestination({
          ...plain,
          channel: "instagram",
          name: "Diwali Sale!",
        }),
      ).utm_campaign,
      "diwali-sale",
    );
  });

  void it("the destination's own parameters and #part are kept", () => {
    const destination = campaignDestination({
      ...plain,
      destination: "/courses/node/overview?checkout=1&utm_source=mine#price",
      channel: "whatsapp",
      utm_content: "story",
    });
    assert.ok(destination.endsWith("#price"));
    const query = queryOf(destination);
    assert.equal(query.checkout, "1");
    assert.equal(query.utm_source, "mine");
    assert.equal(query.utm_medium, "message");
    assert.equal(query.utm_content, "story");
  });

  void it("without a channel only what is set is added", () => {
    assert.deepEqual(
      queryOf(campaignDestination({ ...plain, coupon_id: plain.id })),
      { vl: plain.id },
    );
  });

  void it("only another site's link can be a permanent redirect", () => {
    const permanent = { ...plain, redirect_status: 301 };
    assert.equal(redirectStatusOf(permanent), 302);
    assert.equal(
      redirectStatusOf({ ...permanent, destination: "https://example.com" }),
      301,
    );
    assert.equal(
      redirectStatusOf({
        destination: "https://example.com",
        redirect_status: 302,
      }),
      302,
    );
  });

  void it("an offer is a coupon, a celebration or words", () => {
    assert.equal(hasOffer(plain), false);
    assert.equal(hasOffer({ ...plain, celebration: "poppers" }), true);
    assert.equal(hasOffer({ ...plain, offer_message: "Hello" }), true);
  });
});
