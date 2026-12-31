import { ElevatedCard } from "../../components/ElevatedCard";
import { CenteredLoadingSpinner } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";

/**
 * A challenge page before its data: loading, not there, or the reason it
 * did not load with a way to ask again.
 */
export function ChallengeState({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  if (!error) return <CenteredLoadingSpinner label="Loading the challenge" />;
  const { status, message } = getApiError(error);
  return (
    <ElevatedCard padded className="text-base text-(--text-secondary)">
      {status === 404 ? (
        "This challenge is not available."
      ) : (
        <>
          {message}{" "}
          <button
            type="button"
            onClick={onRetry}
            className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-(--text) underline"
          >
            Try again
          </button>
        </>
      )}
    </ElevatedCard>
  );
}
