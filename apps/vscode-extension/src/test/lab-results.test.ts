import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createCheckLine,
  createLabResults,
  createPageSide,
  decorationFor,
  runStatusBar,
  statusFor,
} from "../lab-results.ts";
import { LAB_SCHEME, type LabArgs } from "../tree-model.ts";

const args = (assignmentId = crypto.randomUUID()): LabArgs => ({
  site: "https://learn.example.com",
  courseId: crypto.randomUUID(),
  lessonId: crypto.randomUUID(),
  assignmentId,
});
const uri = (a: LabArgs, done = 0) =>
  `${LAB_SCHEME}:/${a.assignmentId}?done=${done}`;

describe("createLabResults", () => {
  it("remembers the last result per lab and the latest one overall", () => {
    const r = createLabResults();
    const a = args();
    const b = args();
    r.set(a, 1, 3);
    r.set(b, 3, 3);
    assert.equal(r.get(a.assignmentId)?.passed, 1);
    assert.equal(r.get(b.assignmentId)?.total, 3);
    assert.equal(r.latest()?.args.assignmentId, b.assignmentId);
    r.set(a, 2, 3);
    assert.equal(r.get(a.assignmentId)?.passed, 2);
    assert.equal(r.latest()?.args.assignmentId, a.assignmentId);
  });

  it("finds a lab whatever the letter case of its id", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 0, 1);
    assert.ok(r.get(a.assignmentId.toUpperCase()));
  });

  it("clear forgets a lab's local pass mark, and the latest when it is that lab's", () => {
    const r = createLabResults();
    const a = args();
    const b = args();
    r.set(a, 3, 3);
    r.set(b, 1, 3);
    let calls = 0;
    r.onChange(() => void calls++);
    r.clear(b.assignmentId);
    assert.equal(r.get(b.assignmentId), undefined);
    assert.equal(r.latest(), undefined);
    assert.equal(r.get(a.assignmentId)?.passed, 3);
    r.clear(b.assignmentId);
    assert.equal(calls, 1);
  });

  it("tells listeners on every result, and stops after they leave", () => {
    const r = createLabResults();
    let calls = 0;
    const stop = r.onChange(() => void calls++);
    r.set(args(), 0, 1);
    r.set(args(), 1, 1);
    stop();
    r.set(args(), 1, 1);
    assert.equal(calls, 2);
  });
});

describe("decorationFor", () => {
  it("shows the number of failing checks", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 1, 4);
    assert.deepEqual(decorationFor(uri(a), r), {
      badge: "3",
      tooltip: "3 checks failing",
    });
    // The lab's name keeps its colour.
    assert.equal(decorationFor(uri(a), r)?.color, undefined);
    r.set(a, 3, 4);
    assert.equal(decorationFor(uri(a), r)?.tooltip, "1 check failing");
  });

  it("never needs more than two characters", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 0, 250);
    assert.equal(decorationFor(uri(a), r)?.badge, "99");
  });

  it("adds no badge to a pass: the row's own green icon is the one mark", () => {
    const r = createLabResults();
    const a = args();
    assert.equal(decorationFor(uri(a, 1), r), undefined);
    r.set(a, 2, 2);
    assert.equal(decorationFor(uri(a, 0), r), undefined);
    assert.equal(decorationFor(uri(a, 1), r), undefined);
  });

  it("adds no badge to a passed lab, also when a later run fails", () => {
    const r = createLabResults();
    const a = args();
    r.set(a, 0, 2);
    assert.equal(decorationFor(uri(a, 1), r), undefined);
    // As VS Code writes the row's address back: the "=" is encoded.
    assert.equal(
      decorationFor(uri(a, 1).replace("done=", "done%3D"), r),
      undefined,
    );
    assert.equal(
      decorationFor(uri(a, 0).replace("done=", "done%3D"), r)?.badge,
      "2",
    );
  });

  it("shows nothing for an unknown lab, or another kind of address", () => {
    const r = createLabResults();
    const a = args();
    assert.equal(decorationFor(uri(a, 0), r), undefined);
    r.set(a, 0, 2);
    assert.equal(
      decorationFor(`file:///${a.assignmentId}?done=1`, r),
      undefined,
    );
    assert.equal(decorationFor("not a uri", r), undefined);
  });
});

describe("statusFor", () => {
  it("says what the latest result is, in a shape and a word", () => {
    const a = args();
    const r = createLabResults();
    assert.equal(statusFor(r.latest()), undefined);
    r.set(a, 1, 3);
    assert.equal(statusFor(r.latest())?.text, "$(error) 2 checks failing");
    r.set(a, 1, 2);
    assert.equal(statusFor(r.latest())?.text, "$(error) 1 check failing");
    r.set(a, 2, 2);
    assert.equal(statusFor(r.latest())?.text, "$(pass-filled) Passed");
  });
});

describe("the one check item", () => {
  const setup = () => {
    const drawn: (string | undefined)[] = [];
    const line = createCheckLine((text) => void drawn.push(text));
    return { drawn, line };
  };

  it("shows the run's words over the page's, and the page's again after", () => {
    const { drawn, line } = setup();
    line.page("p");
    line.run("r");
    line.page("p2");
    assert.deepEqual(drawn, ["p", "r", "r"]);
    line.run(undefined);
    assert.equal(drawn.at(-1), "p2");
    line.page(undefined);
    assert.equal(drawn.at(-1), undefined);
  });

  it("drops the page's words once the run takes the line", () => {
    const { drawn, line } = setup();
    line.page("p");
    line.run("r");
    line.run(undefined);
    assert.equal(drawn.at(-1), undefined);
  });

  it("never gets page words from what a run tells the results", () => {
    const { drawn, line } = setup();
    const results = createLabResults();
    const page = createPageSide(results, line.page);
    const a = args();
    const b = args();
    results.set(a, 1, 2);
    assert.equal(drawn.at(-1), "$(error) 1 check failing");
    assert.equal(page.shown?.args, a);

    page.fromRun(() => results.set(b, 2, 2));
    page.fromRun(() => results.clear(b.assignmentId));
    assert.deepEqual(drawn, ["$(error) 1 check failing"]);

    page.fromRun(() => results.clear(a.assignmentId));
    assert.equal(drawn.at(-1), undefined, "a taken-back result leaves");
    assert.equal(page.shown, undefined);
  });

  it("gives run & check a bar that hides, keeps its words and shows them again", () => {
    const { drawn, line } = setup();
    const bar = runStatusBar(line.run, line.page);
    bar.text = "r";
    assert.deepEqual(drawn, [], "nothing shows before show()");
    bar.show();
    assert.equal(drawn.at(-1), "r");
    bar.hide();
    line.page("p");
    assert.equal(drawn.at(-1), "p");
    bar.text = "r2";
    assert.equal(drawn.at(-1), "p", "a text set while hidden is only kept");
    assert.equal(bar.text, "r2");
    bar.show();
    assert.equal(drawn.at(-1), "r2");
    bar.text = "r3";
    assert.equal(drawn.at(-1), "r3");

    line.page("p2");
    bar.hide();
    bar.dropPage();
    assert.equal(drawn.at(-1), undefined);
  });
});
