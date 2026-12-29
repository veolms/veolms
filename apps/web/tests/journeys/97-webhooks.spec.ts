/**
 * Platform → Webhooks, as a teacher uses it: connect a tool by its address,
 * send a test, see a real sign-up arrive, send it again, turn the webhook on
 * again after the tool stopped it, turn it off and delete it. The tool is a small
 * receiver on this machine.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { expect, test } from "./support/test";

interface Received {
  id: string;
  type: string;
  test: boolean;
  data: { user: { email?: string } };
}

/** Stands in for Zapier. Answers "gone" while `refuses` says so. */
async function startTool() {
  const tool = {
    received: [] as Received[],
    refuses: () => false,
    address: "",
    server: undefined as unknown as Server,
  };
  tool.server = createServer((request, response) => {
    let text = "";
    request.on("data", (part) => (text += part));
    request.on("end", () => {
      const message = JSON.parse(text) as Received;
      tool.received.push(message);
      const refused = tool.refuses();
      response.writeHead(refused ? 410 : 200).end(refused ? "Gone" : "ok");
    });
  });
  await new Promise<void>((done) => tool.server.listen(0, "127.0.0.1", done));
  const { port } = tool.server.address() as AddressInfo;
  tool.address = `http://127.0.0.1:${port}/hooks/catch/1/abc`;
  return tool;
}

test("a teacher connects a tool, tests it, sees a sign-up arrive and turns it on again after it stopped", async ({
  page,
  academy,
}) => {
  // Several waits for the worker, which looks for messages every second.
  test.setTimeout(180_000);
  const tool = await startTool();
  try {
    await academy.signInAsAdmin();
    await page.goto("/platform/webhooks");
    const panel = page.getByRole("complementary", { name: "Webhook details" });
    const name = `Sheet ${Date.now().toString(36)}`;

    // Nothing filled in: said at the field, and nothing is made.
    await page
      .getByRole("button", { name: "Add webhook" })
      .first()
      .click({ timeout: 60_000 });
    const form = page.getByRole("form", { name: "New webhook" });
    await form.getByRole("button", { name: "Add webhook" }).click();
    await expect(form.getByText("Paste the address to send to.")).toBeVisible();

    await form.getByLabel("Address to send to").fill(tool.address);
    await form.getByLabel("Name").fill(name);
    await form.getByRole("button", { name: "Add webhook" }).click();
    await expect(page.getByText("Copy the secret now")).toBeVisible();

    // A test arrives at once, marked as one.
    await panel.getByRole("button", { name: "Send test" }).click();
    await expect(panel.getByText(/answered 200 in/u)).toBeVisible();
    expect(tool.received).toHaveLength(1);
    expect(tool.received[0]).toMatchObject({
      type: "user.registered",
      test: true,
    });

    // Someone signs up: the tool hears of it by itself.
    const arrived = await academy.createLearner("hooked");
    const about = (email: string) =>
      tool.received.filter((message) => message.data.user.email === email);
    await expect
      .poll(() => about(arrived.email).length, { timeout: 30_000 })
      .toBe(1);
    expect(about(arrived.email)[0]).toMatchObject({
      type: "user.registered",
      test: false,
    });

    // Sent again from its page, it is the same message with the same id.
    const messages = panel.getByRole("list", { name: "Messages" });
    await messages
      .getByRole("button", { name: /^New student Delivered/u })
      .click({ timeout: 30_000 });
    await expect(panel.getByText(arrived.email)).toBeVisible();
    await panel.getByRole("button", { name: "Send again" }).click();
    await expect
      .poll(() => about(arrived.email).length, { timeout: 30_000 })
      .toBe(2);
    expect(about(arrived.email)[1]!.id).toBe(about(arrived.email)[0]!.id);
    await panel.getByRole("button", { name: "All messages" }).click();

    // The tool says nobody listens there: the webhook stops and says so.
    // Turned on again, what waited arrives.
    tool.refuses = () => true;
    const waited = await academy.createLearner("waited");
    await expect(panel.getByText(/^Stopped/u)).toBeVisible({
      timeout: 40_000,
    });
    tool.refuses = () => false;
    await panel.getByRole("button", { name: "Turn on" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Turn on" })
      .click();
    await expect
      .poll(() => about(waited.email).length, { timeout: 30_000 })
      .toBe(2);

    // Off: nobody hears of the next sign-up. Then gone.
    await panel.getByRole("button", { name: "Turn off" }).click();
    await expect(panel.getByRole("button", { name: "Turn on" })).toBeVisible();
    const unheard = await academy.createLearner("unheard");
    await panel.getByRole("button", { name: "Delete" }).click();
    // Held down, as the button asks.
    await page
      .getByRole("button", { name: "Hold to Delete webhook" })
      .click({ delay: 2_500 });
    await expect(page.getByText(name)).toHaveCount(0);
    expect(about(unheard.email)).toEqual([]);
  } finally {
    tool.server.close();
  }
});
