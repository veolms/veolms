export const GENERIC_API_ERROR_MESSAGE =
  "Something went wrong on our end. Please try again later.";

/**
 * A request that got no answer at all. It may never have left the device,
 * so blaming the server ("on our end") sent students looking in the wrong
 * place, and support found nothing in the server logs. Kept to one short
 * sentence: it is shown beside a field's label (the sign-in window's Email),
 * where the longer "Can't reach our server. …" wrapped onto two lines.
 */
export const UNREACHABLE_API_ERROR_MESSAGE =
  "Check your connection and try again.";

export interface ApiError {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

/** The server's own answer (4xx): asking again gives the same one. */
export function isClientError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * Whether a request failed because there was no network: the app client's
 * `ERR_NETWORK`, or `fetch` rejecting outright. A server that answered,
 * even with an error, is not a network failure.
 */
export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ERR_NETWORK"
  );
}

interface HttpErrorLike {
  isAxiosError?: boolean;
  code?: string;
  response?: {
    status?: number;
    data?: {
      message?: string;
      code?: string;
      error?: { message?: string; code?: string };
    };
  };
}

/**
 * The fetch-based API client marks its errors with the same `isAxiosError`
 * flag (and response/config layout) the axios client used, so this check is
 * equivalent to the axios.isAxiosError call it replaces without pulling
 * axios into the startup bundle.
 */
function isHttpClientError(error: unknown): error is HttpErrorLike {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as HttpErrorLike).isAxiosError === true
  );
}

function isTechnicalApiError(
  status: number,
  code: string,
  message: string,
): boolean {
  return (
    status >= 500 ||
    code.trim().toUpperCase() === "INTERNAL_SERVER_ERROR" ||
    code.trim().toUpperCase() === "ROUTE_NOT_FOUND" ||
    // A request the app built wrong: its wording is for developers.
    code.trim().toUpperCase() === "REQUEST_VALIDATION_FAILED" ||
    /documented schema/i.test(message) ||
    /^Route\s+\w+\s+\/.*\s+does not exist\.?$/i.test(message.trim())
  );
}

function getSafeApiMessage(status: number, code: string, message: string) {
  // No answer came, so there is no fault of the server to report.
  if (code === "ERR_NETWORK") return UNREACHABLE_API_ERROR_MESSAGE;
  return isTechnicalApiError(status, code, message)
    ? GENERIC_API_ERROR_MESSAGE
    : message || GENERIC_API_ERROR_MESSAGE;
}

/**
 * The API client already rejects with a normalised `ApiError`. A caller that
 * passes that rejection through `getApiError` again must get it back as is;
 * treating it as an unknown value replaced its code and message with the
 * generic ones.
 */
function isNormalisedApiError(error: unknown): error is ApiError {
  if (typeof error !== "object" || error === null || error instanceof Error) {
    return false;
  }
  const candidate = error as Partial<ApiError>;
  return (
    typeof candidate.status === "number" &&
    typeof candidate.code === "string" &&
    typeof candidate.message === "string"
  );
}

/**
 * A refusal that asking again will not change (gone, no access, bad request).
 * Not a signed-out session (401), a timeout (408) or "too many requests"
 * (429): those pass, so the caller keeps its work and tries later.
 */
export function isFinalRefusal(status: number): boolean {
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

export function getApiError(error: unknown): ApiError {
  if (isNormalisedApiError(error)) {
    // Counted as a 500, but it never was the server's: its words stay.
    if (isNetworkFailure(error)) return error;
    // Already in shape, but its words still must not be technical ones.
    const message = getSafeApiMessage(error.status, error.code, error.message);
    return message === error.message ? error : { ...error, message };
  }

  if (isHttpClientError(error)) {
    const data = error.response?.data;
    const status = error.response?.status || 500;
    const code =
      data?.error?.code || data?.code || error.code || "UNKNOWN_ERROR";

    const message =
      data?.error?.message || data?.message || GENERIC_API_ERROR_MESSAGE;

    return {
      status,
      code,
      message: getSafeApiMessage(status, code, message),
      details: data,
    };
  }

  if (error instanceof Error) {
    return {
      status: 500,
      code: "UNKNOWN_ERROR",
      message: GENERIC_API_ERROR_MESSAGE,
    };
  }

  return {
    status: 500,
    code: "UNKNOWN_ERROR",
    message: GENERIC_API_ERROR_MESSAGE,
  };
}
