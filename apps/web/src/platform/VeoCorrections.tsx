import { VEO_EXAMPLE_MAX, type VeoCorrection } from "@veolms/contracts";
import { useState } from "react";
import { Link } from "react-router";

import { Button } from "../components/Button";
import { inputClass } from "../components/formStyles";
import { getApiError } from "../lib/api-error";
import {
  useApproveVeoCorrection,
  useRejectVeoCorrection,
  useVeoCorrections,
  useWithdrawVeoCorrection,
} from "../services/veo-agent";
import { SUPPORT_CATEGORIES } from "../support/supportCatalog";
import { PlatformSettingsStatus } from "./PlatformSettingsStatus";

type Notify = ((message: string) => void) | undefined;

const ROW =
  "grid gap-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] py-4 first:border-t-0";

/** What was changed, in words: "Video → Payment". */
function Change({ correction }: { correction: VeoCorrection }) {
  const { oldCategory, newCategory, owner, ticket, changedBy } = correction;
  const name = (category: VeoCorrection["newCategory"]) =>
    SUPPORT_CATEGORIES[category].short;
  return (
    <div>
      <p className="m-0 text-sm font-semibold text-(--text)">
        {oldCategory === newCategory
          ? `${name(newCategory)} was right`
          : `${name(oldCategory)} → ${name(newCategory)}`}
        {owner ? (
          <span className="font-normal text-(--text-secondary)">
            {" "}
            (owner: {owner.from} → {owner.to})
          </span>
        ) : null}
      </p>
      <p className="m-0 mt-0.5 text-xs break-words text-(--muted)">
        <Link
          to={`${ticket.kind === "feedback" ? "/support-inbox/feedback" : "/support-inbox"}?ticket=${ticket.id}`}
          className="font-semibold text-(--accent-ink,var(--accent))"
        >
          #{ticket.number}
        </Link>{" "}
        {ticket.title}
        {changedBy ? `. Changed by ${changedBy}` : ""}
      </p>
    </div>
  );
}

function Waiting({
  correction,
  setNotice,
}: {
  correction: VeoCorrection;
  setNotice: Notify;
}) {
  const [example, setExample] = useState(correction.example);
  const approve = useApproveVeoCorrection();
  const reject = useRejectVeoCorrection();
  const busy = approve.isPending || reject.isPending;
  const { id, version } = correction;
  const told = (message: string) => ({
    onSuccess: () => setNotice?.(message),
    onError: (error: unknown) => setNotice?.(getApiError(error).message),
  });
  return (
    <li className={ROW}>
      <Change correction={correction} />
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          approve.mutate(
            { id, version, example: example.trim() },
            told("Approved. Veo can use this example."),
          );
        }}
      >
        <label
          htmlFor={`example-${id}`}
          className="text-xs font-semibold text-(--text-secondary)"
        >
          Example for #{correction.ticket.number}
        </label>
        <input
          id={`example-${id}`}
          maxLength={VEO_EXAMPLE_MAX}
          value={example}
          onChange={(event) => setExample(event.target.value)}
          className={`${inputClass} w-full`}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || example.trim().length < 3}>
            Approve
          </Button>
          <Button
            type="button"
            variant="quiet"
            disabled={busy}
            onClick={() =>
              reject.mutate(
                { id, version },
                told("Veo won't use this as an example."),
              )
            }
          >
            Don&rsquo;t use
          </Button>
        </div>
      </form>
    </li>
  );
}

function Approved({
  correction,
  setNotice,
}: {
  correction: VeoCorrection;
  setNotice: Notify;
}) {
  const withdraw = useWithdrawVeoCorrection();
  const { id, version, example, newCategory } = correction;
  return (
    <li className={`${ROW} sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center`}>
      <p className="m-0 text-sm break-words text-(--text)">
        &ldquo;{example}&rdquo;{" "}
        <span className="text-(--muted)">
          is {SUPPORT_CATEGORIES[newCategory].short}
        </span>
      </p>
      <div>
        <Button
          type="button"
          variant="quiet"
          aria-label={`Stop using: ${example}`}
          disabled={withdraw.isPending}
          onClick={() =>
            withdraw.mutate(
              { id, version },
              {
                onSuccess: () =>
                  setNotice?.("Veo no longer uses this example."),
                onError: (error) => setNotice?.(getApiError(error).message),
              },
            )
          }
        >
          Stop using
        </Button>
      </div>
    </li>
  );
}

/** Platform → AI: what the team changed on Veo's tickets, to learn from. */
export function VeoCorrections({ setNotice }: { setNotice: Notify }) {
  const query = useVeoCorrections();
  if (query.data === null) return null;
  const data = query.data;
  return (
    <div className="mt-6">
      <h4 className="m-0 text-sm font-semibold text-(--text)">Corrections</h4>
      <p className="mt-1 mb-3 text-sm text-(--muted)">
        When the team changes the area or owner of a ticket Veo made, it shows
        up here. Approve one, and Veo uses its example to pick the right area
        for messages like it. Write it in your own words, with no names or
        personal details. Who owns an area is set below, not learned.
      </p>
      {data ? (
        <>
          {data.waiting.length === 0 ? (
            <p className="m-0 text-sm text-(--muted)">
              Nothing to look at right now.
            </p>
          ) : (
            <ul aria-label="To look at" className="m-0 list-none p-0">
              {data.waiting.map((correction) => (
                <Waiting
                  // Changed again meanwhile: start from what it is now.
                  key={`${correction.id}-${correction.version}`}
                  correction={correction}
                  setNotice={setNotice}
                />
              ))}
            </ul>
          )}
          {data.waitingTotal > data.waiting.length ? (
            <p className="m-0 text-xs text-(--muted)">
              {data.waitingTotal - data.waiting.length} older ones show up when
              these are done.
            </p>
          ) : null}
          {data.approved.length > 0 ? (
            <>
              <h5 className="m-0 mt-4 text-xs font-semibold text-(--text-secondary)">
                Examples Veo uses
              </h5>
              <ul aria-label="Examples Veo uses" className="m-0 list-none p-0">
                {data.approved.map((correction) => (
                  <Approved
                    key={correction.id}
                    correction={correction}
                    setNotice={setNotice}
                  />
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : (
        <PlatformSettingsStatus
          isError={query.isError}
          onRetry={() => void query.refetch()}
        />
      )}
    </div>
  );
}
