import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { journeyFailures } from "./run.mjs";

test("journey failures come out of Playwright's JSON report with file, line and clean message", () => {
  const repoRoot = path.resolve("/repo");
  const report = {
    suites: [
      {
        title: "01-sign-in.spec.ts",
        file: "01-sign-in.spec.ts",
        specs: [
          {
            title: "signs in",
            ok: true,
            file: "01-sign-in.spec.ts",
            line: 5,
            tests: [],
          },
        ],
        suites: [
          {
            title: "wrong code",
            file: "01-sign-in.spec.ts",
            specs: [
              {
                title: "shows an error for a wrong code",
                ok: false,
                file: "01-sign-in.spec.ts",
                line: 40,
                tests: [
                  {
                    results: [
                      {
                        status: "failed",
                        error: {
                          message:
                            "\u001b[31mError: expect(locator).toBeVisible()\u001b[39m\nLocator: getByText('Wrong code')",
                          location: {
                            file: path.join(
                              repoRoot,
                              "apps/web/tests/journeys/01-sign-in.spec.ts",
                            ),
                            line: 52,
                            column: 7,
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(journeyFailures(report, repoRoot), [
    {
      name: "shows an error for a wrong code",
      file: "apps/web/tests/journeys/01-sign-in.spec.ts",
      line: 52,
      message:
        "Error: expect(locator).toBeVisible()\nLocator: getByText('Wrong code')",
    },
  ]);
});
