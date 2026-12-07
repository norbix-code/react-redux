/**
 * Serializable error shape returned by `norbixBaseQuery` to RTK Query.
 *
 * RTK Query stores the error in the Redux state, so it must be plain JSON —
 * we cannot store a `NorbixError` instance directly (Error objects don't
 * serialize cleanly). This shape preserves the high-signal fields the SDK
 * already exposes and is safe to round-trip through the store / devtools.
 *
 * The message and the error code are the gateway's own: `@norbix.ai/ts` reads
 * them out of `responseStatus.errors[]`, where the gateway puts them
 * (10b-files slice ERRORS, issue #66). Each field is here under two names —
 * `httpStatus` / `errorCode` / `errors` are the names every Norbix SDK uses,
 * `status` / `code` / `fieldErrors` are the same values under the names this
 * package has always used.
 */
export interface SerializedNorbixErrorItem {
  errorCode?: string;
  fieldName?: string;
  message?: string;
  meta?: Record<string, string | null>;
}

/**
 * The second sign-in step of a project that asks for an e-mailed code after the
 * password (project setting `RequireSignInEmailCode`). Set on the error of
 * `useLoginMutation` / `useSignInMutation` when the gateway answered HTTP 401
 * `CM-ERRORS-MEMBERSHIP-USERS-055`…`059`:
 * - `codeNeeded` — the password was right, a 6-digit code was e-mailed, nobody is
 *   signed in. Ask for the code and call the same mutation again with the same
 *   user name and password plus `signInCode`. The same call without a code sends
 *   a new one (nothing new within 30 seconds).
 * - `wrongCode` — wrong, used or older than 10 minutes.
 * - `locked` — five wrong codes: locked for 30 minutes.
 * - `tooManyCodes` — five codes sent within 30 minutes.
 * - `cannotSend` — the project cannot send the e-mail right now.
 */
export interface SerializedSignInCodeStep {
  kind: 'codeNeeded' | 'wrongCode' | 'locked' | 'tooManyCodes' | 'cannotSend';
  /** How the code travels (`EmailCode`). Only for `codeNeeded`. */
  method?: string;
  /** The masked address the code went to (`to•••@example.com`). Only for `codeNeeded`. */
  sentTo?: string;
}

const SIGN_IN_CODE_KINDS: Record<string, SerializedSignInCodeStep['kind']> = {
  'CM-ERRORS-MEMBERSHIP-USERS-055': 'codeNeeded',
  'CM-ERRORS-MEMBERSHIP-USERS-056': 'wrongCode',
  'CM-ERRORS-MEMBERSHIP-USERS-057': 'locked',
  'CM-ERRORS-MEMBERSHIP-USERS-058': 'tooManyCodes',
  'CM-ERRORS-MEMBERSHIP-USERS-059': 'cannotSend',
};

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined;

/**
 * Read the step from a thrown SDK error. A newer `@norbix.ai/ts` says it itself
 * (`kind`, `method`, `sentTo` on `NorbixSignInCodeError`); for an older one the
 * gateway's code and `responseStatus.meta` of the raw body say the same.
 */
function signInCodeStepOf(
  e: { status?: number; kind?: unknown; method?: unknown; sentTo?: unknown; raw?: unknown },
  status: number,
  codes: Array<string | undefined>,
): SerializedSignInCodeStep | undefined {
  if (status !== 401) return undefined;
  const kind = codes.map((c) => (c ? SIGN_IN_CODE_KINDS[c] : undefined)).find((k) => k);
  if (!kind) return undefined;
  const raw = e.raw as { responseStatus?: { meta?: Record<string, unknown> } } | undefined;
  const meta = raw?.responseStatus?.meta ?? {};
  const method = text(e.method) ?? text(meta['method']);
  const sentTo = text(e.sentTo) ?? text(meta['sentTo']);
  return { kind, ...(method ? { method } : {}), ...(sentTo ? { sentTo } : {}) };
}

export interface SerializedNorbixError {
  /** HTTP status (0 for network / timeout). 200 when the gateway refused a 200 answer. */
  status: number;
  /** Same value as `status`. The name every Norbix SDK uses for it. */
  httpStatus: number;
  /** Machine-readable error code, e.g. `CM-ERRORS-FILES-016`. */
  code?: string;
  /** Same value as `code`. The name every Norbix SDK uses for it. */
  errorCode?: string;
  /** Human-readable message from the SDK / gateway. */
  message: string;
  /** Every error the gateway sent, in the order it sent them. */
  fieldErrors: SerializedNorbixErrorItem[];
  /** Same list as `fieldErrors`. The name every Norbix SDK uses for it. */
  errors: SerializedNorbixErrorItem[];
  /** Originating URL when known, useful for debugging. */
  url?: string;
  /**
   * Seconds to wait before sending again, from the answer's `Retry-After`
   * header (e.g. a 429 from `writeLogs`). Only when the gateway sent one.
   */
  retryAfterSeconds?: number;
  /**
   * Set when a password sign-in stopped at the second step (a code by e-mail
   * after the password). See {@link SerializedSignInCodeStep}.
   */
  signInCode?: SerializedSignInCodeStep;
}

/**
 * Convert an unknown thrown value (typically a NorbixError) into the
 * serializable shape RTK Query stores in state.
 *
 * Both name sets are read, because `httpStatus` / `errorCode` / `errors` are
 * getters on `NorbixError` (on the prototype, so a spread would miss them).
 */
export function serializeNorbixError(err: unknown): SerializedNorbixError {
  if (err && typeof err === 'object') {
    const e = err as {
      status?: number;
      httpStatus?: number;
      code?: string;
      errorCode?: string;
      message?: string;
      fieldErrors?: SerializedNorbixErrorItem[];
      errors?: SerializedNorbixErrorItem[];
      url?: string;
      retryAfterSeconds?: number;
      kind?: unknown;
      method?: unknown;
      sentTo?: unknown;
      raw?: unknown;
    };
    const status =
      typeof e.status === 'number' ? e.status : typeof e.httpStatus === 'number' ? e.httpStatus : 0;
    const code = e.code ?? e.errorCode;
    const list = Array.isArray(e.fieldErrors)
      ? e.fieldErrors
      : Array.isArray(e.errors)
        ? e.errors
        : [];
    const signInCode = signInCodeStepOf(e, status, [code, ...list.map((i) => i.errorCode)]);
    return {
      status,
      httpStatus: status,
      code,
      errorCode: code,
      message: e.message ?? 'Unknown Norbix error',
      fieldErrors: list,
      errors: list,
      url: e.url,
      ...(typeof e.retryAfterSeconds === 'number'
        ? { retryAfterSeconds: e.retryAfterSeconds }
        : {}),
      ...(signInCode ? { signInCode } : {}),
    };
  }
  const message = typeof err === 'string' ? err : 'Unknown Norbix error';
  return {
    status: 0,
    httpStatus: 0,
    message,
    fieldErrors: [],
    errors: [],
  };
}
