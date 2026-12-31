import type { Norbix } from '@norbix.ai/ts';

import type { Builder } from '../index.js';
import type { Arg, Result } from '../types.js';

type LoginArg = Parameters<Norbix['login']>[0];
type LoginResult = Awaited<ReturnType<Norbix['login']>>;

type AuthenticateFn = Norbix['api']['auth']['authenticate'];
type BrowserSignInFn = Norbix['api']['auth']['browserSignIn'];
type ExchangeSocialCodeFn = Norbix['api']['auth']['exchangeSocialCode'];
type CompleteSocialSignInFn = Norbix['api']['auth']['completeSocialSignIn'];
type SignInWithIdTokenFn = Norbix['api']['auth']['signInWithIdToken'];
type CompleteSocialSignInFromUrlFn = Norbix['api']['auth']['completeSocialSignInFromUrl'];
type MergeSocialSignInFn = Norbix['api']['auth']['mergeSocialSignIn'];

/**
 * Auth-related endpoints.
 *
 * - `login` calls `client.login(...)` directly — it mutates client state
 *   (stores the bearer token) so after a successful login you typically
 *   want to invalidate cached data. The mutation already invalidates the
 *   most-affected tags; for a hard reset call `dispatch(norbixApi.util.resetApiState())`.
 * - `authenticate` is the lower-level `api.auth.authenticate` endpoint and
 *   does not store the token on the client. Most apps use `login` instead.
 * - `signIn` and `signOut` are for a client with `auth: { type: 'browserSession' }`.
 *   `signIn` calls `api.auth.browserSignIn`, so no session id reaches the Redux
 *   store. `signOut` ends the session on the server; `logout` only clears the
 *   client's local token.
 * - `exchangeSocialCode` trades the one-time code from the social sign-in
 *   return page (and the PKCE `codeVerifier` when the start sent a challenge)
 *   for the project JWT and, like `login`, stores it on a client with no
 *   `auth` mode. `completeSocialSignIn` reads the return page first (a link
 *   code or an `error=` is handed back without a call) and sends the verifier
 *   that `norbix.api.auth.redirectToSocialSignIn` kept. Build the start URL
 *   with `useSocialSignInUrl` (pass `codeChallenge` for PKCE).
 * - `signInWithIdToken` is the native sign-in on a phone: the app signs in
 *   with the provider's own library (Sign in with Apple, Google Sign-In,
 *   Facebook) and sends the token (`{ provider, idToken, rawNonce, … }`;
 *   `createNonce()` from `@norbix.ai/ts` makes the nonce). Like `login`, it
 *   stores the JWT on a client with no `auth` mode.
 * - `mergeSocialSignIn` is the merge step: a social sign-in answered
 *   `merge_required` (the e-mail belongs to a password account that never
 *   verified it — `kind: 'mergeRequired'` from `completeSocialSignIn`, or
 *   `readSocialMergeRequired(error)` from `@norbix.ai/ts` on a failed
 *   `signInWithIdToken`). Send `{ provider, ticket, password, codeVerifier? }`;
 *   like `login`, it stores the JWT on a client with no `auth` mode.
 */
const SIGNED_IN_TAGS = [
  { type: 'MembershipUsers', id: 'LIST' },
  { type: 'AccountProfile', id: 'CURRENT' },
  { type: 'Account', id: 'Profile' },
] as const;

const SIGNED_OUT_TAGS = [
  ...SIGNED_IN_TAGS,
  { type: 'DatabaseCollections' },
  { type: 'DatabaseSchemas' },
] as const;

export const apiAuth = (b: Builder) => ({
  login: b.mutation<LoginResult, LoginArg>({
    query: (creds) => (norbix) => norbix.login(creds),
    invalidatesTags: SIGNED_IN_TAGS,
  }),

  authenticate: b.mutation<Result<AuthenticateFn>, Arg<AuthenticateFn>>({
    query: (req) => (norbix) => norbix.api.auth.authenticate(req),
  }),

  signIn: b.mutation<Awaited<ReturnType<BrowserSignInFn>>, Parameters<BrowserSignInFn>[0]>({
    query: (credentials) => (norbix) => norbix.api.auth.browserSignIn(credentials),
    invalidatesTags: SIGNED_IN_TAGS,
  }),

  exchangeSocialCode: b.mutation<
    Awaited<ReturnType<ExchangeSocialCodeFn>>,
    { provider: Parameters<ExchangeSocialCodeFn>[0]; code: string; codeVerifier?: string }
  >({
    query:
      ({ provider, code, codeVerifier }) =>
      async (norbix) => {
        const result = await norbix.api.auth.exchangeSocialCode(provider, code, { codeVerifier });
        if (!norbix.getConfig().auth) norbix.setBearerToken(result.bearerToken);
        return result;
      },
    invalidatesTags: SIGNED_IN_TAGS,
  }),

  completeSocialSignIn: b.mutation<
    Awaited<ReturnType<CompleteSocialSignInFn>>,
    Parameters<CompleteSocialSignInFn>[0] | void
  >({
    query: (url) => async (norbix) => {
      const done = await norbix.api.auth.completeSocialSignIn(url ?? undefined);
      if (done.kind === 'signedIn' && !norbix.getConfig().auth) {
        norbix.setBearerToken(done.result.bearerToken);
      }
      return done;
    },
    invalidatesTags: SIGNED_IN_TAGS,
  }),

  mergeSocialSignIn: b.mutation<
    Awaited<ReturnType<MergeSocialSignInFn>>,
    { provider: Parameters<MergeSocialSignInFn>[0] } & Parameters<MergeSocialSignInFn>[1]
  >({
    query:
      ({ provider, ...input }) =>
      async (norbix) => {
        const result = await norbix.api.auth.mergeSocialSignIn(provider, input);
        if (!norbix.getConfig().auth) norbix.setBearerToken(result.bearerToken);
        return result;
      },
    invalidatesTags: SIGNED_IN_TAGS,
  }),

  signInWithIdToken: b.mutation<
    Awaited<ReturnType<SignInWithIdTokenFn>>,
    { provider: Parameters<SignInWithIdTokenFn>[0] } & Parameters<SignInWithIdTokenFn>[1]
  >({
    query:
      ({ provider, ...input }) =>
      async (norbix) => {
        const result = await norbix.api.auth.signInWithIdToken(provider, input);
        if (!norbix.getConfig().auth) norbix.setBearerToken(result.bearerToken);
        return result;
      },
    invalidatesTags: SIGNED_IN_TAGS,
  }),

  /**
   * Native apps (React Native / Expo): the other half of `useBeginSocialSignIn`. Reads the app callback the auth
   * session ended on and, for a sign-in code, exchanges it with the kept `codeVerifier`; stores the JWT on a client
   * with no `auth` mode, like `completeSocialSignIn`.
   */
  completeSocialSignInFromUrl: b.mutation<
    Awaited<ReturnType<CompleteSocialSignInFromUrlFn>>,
    { callbackUrl: string; codeVerifier: string }
  >({
    query:
      ({ callbackUrl, codeVerifier }) =>
      async (norbix) => {
        const done = await norbix.api.auth.completeSocialSignInFromUrl(callbackUrl, {
          codeVerifier,
        });
        if (done.kind === 'signedIn' && !norbix.getConfig().auth) {
          norbix.setBearerToken(done.result.bearerToken);
        }
        return done;
      },
    invalidatesTags: SIGNED_IN_TAGS,
  }),

  signOut: b.mutation<void, void>({
    query: () => (norbix) => norbix.api.auth.signOut(),
    invalidatesTags: SIGNED_OUT_TAGS,
  }),

  logout: b.mutation<void, void>({
    queryFn: async (_arg, _api, _opts, baseQuery) => {
      const result = await baseQuery((norbix) => {
        norbix.logout();
        return Promise.resolve();
      });
      if (result.error) return { error: result.error };
      return { data: undefined };
    },
    invalidatesTags: SIGNED_OUT_TAGS,
  }),
});
