import assert from "node:assert/strict";
import test from "node:test";

import {
  SURE_TOPIC,
  pickTopic,
  simpleTopic,
  ticketsReply,
  topicQuestion,
  topicReply,
  welcomeText,
  type Topic,
} from "./veo-agent.replies.ts";

const learner = { firstName: "Asha", isTeam: false, canMessage: false };
const ORIGIN = "https://learn.example";

const picked = (choice: string, probability: number) =>
  pickTopic({
    topic: {
      type: "choice",
      choice,
      confidence: probability,
      probabilities: { [choice]: probability },
    },
  });

void test("a topic counts only when Jev is sure enough", () => {
  assert.equal(picked("certificates", 0.9), "certificates");
  assert.equal(picked("certificates", SURE_TOPIC - 0.01), "other");
  assert.equal(picked("constructor", 0.9), "other");
  assert.equal(pickTopic({}), "other");
});

void test("every topic has a reply, and a learner never reads about tasks", () => {
  assert.equal(topicQuestion.type, "choice");
  if (topicQuestion.type !== "choice") return;
  const texts = [welcomeText(learner), ticketsReply([], ORIGIN)];
  for (const topic of Object.keys(topicQuestion.options) as Topic[]) {
    const reply = topicReply(topic, learner, ORIGIN);
    if (topic === "my_tickets" || topic === "other") assert.equal(reply, null);
    else texts.push(reply!);
  }
  assert.doesNotMatch(texts.join("\n"), /\btask/i);
  assert.match(
    topicReply("certificates", learner, ORIGIN)!,
    /https:\/\/learn\.example\/certificates\n/,
  );
  assert.match(topicReply("greeting", learner, ORIGIN)!, /^Hi Asha, how may/);
});

void test("my tickets: open ones only, five at most", () => {
  const tickets = Array.from({ length: 8 }, (_, index) => ({
    id: `id-${index + 1}`,
    number: index + 1,
    title: `Problem ${index + 1}`,
    status: index === 0 ? ("resolved" as const) : ("open" as const),
  }));
  const reply = ticketsReply(tickets, ORIGIN);
  assert.doesNotMatch(reply, /#1 /);
  assert.equal(reply.match(/#\d /g)?.length, 5);
  assert.match(reply, /#2 Problem 2 \(Open\)\n.*\/support\/id-2/);
});

void test("a plain message is known without the AI, only when it is all there is", () => {
  assert.equal(simpleTopic(" Hello!! 👋"), "greeting");
  assert.equal(simpleTopic("धन्यवाद।"), "thanks");
  assert.equal(simpleTopic("Show my tickets?"), "my_tickets");
  assert.equal(simpleTopic("talk to a human"), "talk_to_human");
  assert.equal(simpleTopic("thanks but my payment failed"), null);
  assert.equal(simpleTopic("hello I cannot log in"), null);
  assert.equal(simpleTopic("👍"), null);
});
