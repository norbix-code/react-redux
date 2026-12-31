/* global Headers, Response, RequestInit, URL */
import { Norbix } from '@norbix.ai/ts';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createNorbixBaseQuery } from '../src/baseQuery.js';
import { apiAuth } from '../src/hooks/api/auth.js';
import { apiMembership } from '../src/hooks/api/membership.js';
import { NorbixProvider, useBeginSocialSignIn, useSocialSignInUrl } from '../src/provider.js';

/**
 * Social sign-in and link identity hooks drive the real `@norbix.ai/ts`
 * client with a fake fetch — never a real server — so each test pins the
 * exact verb, URL and body the hook sends.
 */
function fakeBuilder() {
  return {
    query: (def: Record<string, unknown>) => def,
    mutation: (def: Record<string, unknown>) => def,
  } as never;
}

type Def = { query: (args: unknown) => (norbix: unknown) => unknown };

const auth = apiAuth(fakeBuilder()) as unknown as Record<string, Def>;
const membership = apiMembership(fakeBuilder()) as unknown as Record<string, Def>;

const tokenAnswer = {
  bearerToken: 'a.b.c',
  userId: 'usr_1',
  displayName: 'Anna',
  expiresAt: '2026-11-27T10:00:00Z',
  meta: { credentialVersion: 'v7' },
};

function client(body: unknown, config: Record<string, unknown> = {}) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  const norbix = new Norbix(
    {
      projectId: 'pr_1',
      apiVersion: 'v3',
      baseUrl: { api: 'https://api.test', hub: 'https://hub.test' },
      fetch: fetch as never,
      ...config,
    },
    { envSource: {} },
  );
  return { fetch, norbix, baseQuery: createNorbixBaseQuery(() => norbix) };
}

const run = (
  baseQuery: ReturnType<typeof createNorbixBaseQuery>,
  defs: Record<string, Def>,
  name: string,
  args?: unknown,
) => baseQuery(defs[name]!.query(args) as never, {} as never, {});

describe('useExchangeSocialCodeMutation', () => {
  it('POST /v3/membership/auth/social/{provider}/exchange { code }, and stores the JWT', async () => {
    const { fetch, norbix, baseQuery } = client(tokenAnswer);
    const result = await run(baseQuery, auth, 'exchangeSocialCode', {
      provider: 'google',
      code: 'one-time',
    });

    const [url, init] = fetch.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(url).toBe('https://api.test/v3/membership/auth/social/google/exchange');
    expect(JSON.parse(init?.body as string)).toEqual({ code: 'one-time' });
    expect(result).toMatchObject({ data: { bearerToken: 'a.b.c', userId: 'usr_1' } });
    expect(norbix.getConfig().bearerToken).toBe('a.b.c');
  });
});

describe('useSignInWithIdTokenMutation', () => {
  it('POST /v3/membership/auth/social/{provider}/id-token with the token and nonce, and stores the JWT', async () => {
    const { fetch, norbix, baseQuery } = client(tokenAnswer, { bearerToken: 'old.jwt' });
    const result = await run(baseQuery, auth, 'signInWithIdToken', {
      provider: 'apple',
      idToken: 'header.payload.sig',
      rawNonce: 'raw-1',
      givenName: 'Anna',
    });

    const [url, init] = fetch.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(url).toBe('https://api.test/v3/membership/auth/social/apple/id-token');
    expect(JSON.parse(init?.body as string)).toEqual({
      idToken: 'header.payload.sig',
      rawNonce: 'raw-1',
      givenName: 'Anna',
    });
    expect(new Headers(init?.headers).get('Authorization')).toBeNull();
    expect(result).toMatchObject({ data: { bearerToken: 'a.b.c', userId: 'usr_1' } });
    expect(norbix.getConfig().bearerToken).toBe('a.b.c');
  });

  it('Facebook on Android: sends the access token', async () => {
    const { fetch, baseQuery } = client(tokenAnswer);
    await run(baseQuery, auth, 'signInWithIdToken', { provider: 'facebook', accessToken: 'fb' });
    expect(JSON.parse(fetch.mock.calls[0]![1]?.body as string)).toEqual({ accessToken: 'fb' });
  });

  it('without a token: an error, and no request', async () => {
    const { fetch, baseQuery } = client(tokenAnswer);
    const result = await run(baseQuery, auth, 'signInWithIdToken', { provider: 'google' });
    expect(fetch).not.toHaveBeenCalled();
    expect(result).toHaveProperty('error');
  });
});

describe('useMergeSocialSignInMutation', () => {
  it('POST /v3/membership/auth/social/{provider}/merge with ticket, password and verifier, no credentials, and stores the JWT', async () => {
    const { fetch, norbix, baseQuery } = client(tokenAnswer, { bearerToken: 'old.jwt' });
    const result = await run(baseQuery, auth, 'mergeSocialSignIn', {
      provider: 'google',
      ticket: 'tkt-1',
      password: 'Memonerd-Pass-2026!',
      codeVerifier: 'v'.repeat(43),
    });

    const [url, init] = fetch.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(url).toBe('https://api.test/v3/membership/auth/social/google/merge');
    expect(JSON.parse(init?.body as string)).toEqual({
      ticket: 'tkt-1',
      password: 'Memonerd-Pass-2026!',
      codeVerifier: 'v'.repeat(43),
    });
    expect(new Headers(init?.headers).get('Authorization')).toBeNull();
    expect(result).toMatchObject({ data: { bearerToken: 'a.b.c', userId: 'usr_1' } });
    expect(norbix.getConfig().bearerToken).toBe('a.b.c');
  });

  it('without a ticket or password: an error, and no request', async () => {
    const { fetch, baseQuery } = client(tokenAnswer);
    const result = await run(baseQuery, auth, 'mergeSocialSignIn', {
      provider: 'google',
      ticket: '',
      password: 'x',
    });
    expect(result).toHaveProperty('error');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('exchange sends no credentials', () => {
  it.each(['exchangeSocialCode', 'exchangeSocialSignInCode'])(
    '%s: no Authorization, though the client holds an old JWT',
    async (name) => {
      const { fetch, baseQuery } = client(tokenAnswer, { bearerToken: 'old.jwt' });
      const defs = name === 'exchangeSocialCode' ? auth : membership;
      await run(baseQuery, defs, name, { provider: 'google', code: 'one-time' });

      const [, init] = fetch.mock.calls[0]!;
      expect(new Headers(init?.headers).get('Authorization')).toBeNull();
    },
  );
});

describe('useCompleteSocialSignInMutation', () => {
  it('exchanges a sign-in code from the return page', async () => {
    const { fetch, baseQuery } = client(tokenAnswer);
    const result = await run(
      baseQuery,
      auth,
      'completeSocialSignIn',
      'https://app.test/cb?code=c1&provider=github',
    );
    expect(fetch.mock.calls[0]![0]).toBe(
      'https://api.test/v3/membership/auth/social/github/exchange',
    );
    expect(result).toMatchObject({ data: { kind: 'signedIn', provider: 'github' } });
  });

  it('hands a link code back without a request', async () => {
    const { fetch, baseQuery } = client(tokenAnswer);
    const result = await run(
      baseQuery,
      auth,
      'completeSocialSignIn',
      'https://app.test/cb?intent=link&code=c2&provider=google',
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(result).toEqual({ data: { kind: 'link', provider: 'google', code: 'c2' } });
  });
});

describe('link identity mutations', () => {
  it('startLinkIdentity: POST /v3/membership/auth/{UserId}/link-identity/start { provider, returnUrl }', async () => {
    const { fetch, baseQuery } = client(
      { authorizeUrl: 'https://accounts.example/authorize' },
      { bearerToken: 'jwt-1' },
    );
    const result = await run(baseQuery, membership, 'startLinkIdentity', {
      userId: 'usr_1',
      provider: 'google',
      returnUrl: 'https://app.test/settings',
    });

    const [url, init] = fetch.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(url).toBe('https://api.test/v3/membership/auth/usr_1/link-identity/start');
    expect(JSON.parse(init?.body as string)).toEqual({
      provider: 'google',
      returnUrl: 'https://app.test/settings',
    });
    expect(result).toEqual({ data: { authorizeUrl: 'https://accounts.example/authorize' } });
  });

  it('finishLinkIdentity: POST /v3/membership/auth/{UserId}/link-identity { code }', async () => {
    const { fetch, baseQuery } = client({}, { bearerToken: 'jwt-1' });
    await run(baseQuery, membership, 'finishLinkIdentity', { userId: 'usr_1', code: 'link-code' });

    const [url, init] = fetch.mock.calls[0]!;
    expect(init?.method).toBe('POST');
    expect(url).toBe('https://api.test/v3/membership/auth/usr_1/link-identity');
    expect(JSON.parse(init?.body as string)).toEqual({ code: 'link-code' });
  });
});

describe('PKCE through the hooks', () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

  it('exchangeSocialCode sends { code, codeVerifier }', async () => {
    const { fetch, baseQuery } = client(tokenAnswer);
    await run(baseQuery, auth, 'exchangeSocialCode', {
      provider: 'google',
      code: 'one-time',
      codeVerifier: verifier,
    });
    const [, init] = fetch.mock.calls[0]!;
    expect(JSON.parse(init?.body as string)).toEqual({ code: 'one-time', codeVerifier: verifier });
  });

  it('startLinkIdentity sends codeChallenge; finishLinkIdentity sends codeVerifier', async () => {
    const { fetch, baseQuery } = client({ authorizeUrl: 'https://a' }, { bearerToken: 'jwt-1' });
    await run(baseQuery, membership, 'startLinkIdentity', {
      userId: 'usr_1',
      provider: 'github',
      codeChallenge: challenge,
    });
    expect(JSON.parse(fetch.mock.calls[0]![1]?.body as string)).toEqual({
      provider: 'github',
      codeChallenge: challenge,
    });
    await run(baseQuery, membership, 'finishLinkIdentity', {
      userId: 'usr_1',
      code: 'l1',
      codeVerifier: verifier,
    });
    const [url, init] = fetch.mock.calls[1]!;
    expect(url).toBe('https://api.test/v3/membership/auth/usr_1/link-identity');
    expect(JSON.parse(init?.body as string)).toEqual({ code: 'l1', codeVerifier: verifier });
  });

  it('completeLinkIdentity finishes with the kept verifier and clears it', async () => {
    const map = new Map<string, string>([['norbix:pkce:link:github', verifier]]);
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    });
    try {
      const { fetch, baseQuery } = client({}, { bearerToken: 'jwt-1' });
      const result = await run(baseQuery, membership, 'completeLinkIdentity', {
        userId: 'usr_1',
        url: 'https://app.test/settings?intent=link&code=l1&provider=github',
      });
      expect(result).toEqual({ data: { kind: 'linked', provider: 'github' } });
      expect(JSON.parse(fetch.mock.calls[0]![1]?.body as string)).toEqual({
        code: 'l1',
        codeVerifier: verifier,
      });
      expect(map.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('useSocialSignInUrl', () => {
  it('builds the start URL with the project id and an encoded returnUrl, no mode', () => {
    const { norbix, fetch } = client({}, { env: 'TEST' });
    const { result } = renderHook(
      () =>
        useSocialSignInUrl('google', {
          returnUrl: 'https://app.test/cb?x=1',
        }),
      {
        wrapper: ({ children }) => <NorbixProvider client={norbix}>{children}</NorbixProvider>,
      },
    );
    expect(result.current).toBe(
      'https://api.test/v3/membership/auth/social/google?projectId=pr_1&env=TEST' +
        '&returnUrl=https%3A%2F%2Fapp.test%2Fcb%3Fx%3D1',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('native social sign-in (sup_5mQE)', () => {
  // A real Norbix project id: the SDK builds the start on that project's own host.
  const FRANKFURT = 'pr_Igqs1AfB4AZIwIJ7K9xgs';
  const FRANKFURT_HOST = 'https://pr-75af6526cea04a7486d4be6198c6e709.api.norbix.ai/';

  it("useSocialSignInUrl builds the start on the project's own host, never the shared api.norbix.ai", () => {
    const norbix = new Norbix(
      { projectId: FRANKFURT, apiKey: 'k', fetch: vi.fn() as never },
      { envSource: {} },
    );
    const { result } = renderHook(() => useSocialSignInUrl('google'), {
      wrapper: ({ children }) => <NorbixProvider client={norbix}>{children}</NorbixProvider>,
    });
    expect(result.current.startsWith(`${FRANKFURT_HOST}v3/membership/auth/social/google?`)).toBe(
      true,
    );
  });

  it('useBeginSocialSignIn gives the start URL with the app returnUrl and a PKCE challenge, and a verifier; no request', async () => {
    const { norbix, fetch } = client({}, { env: 'TEST' });
    const { result } = renderHook(() => useBeginSocialSignIn(), {
      wrapper: ({ children }) => <NorbixProvider client={norbix}>{children}</NorbixProvider>,
    });
    const start = await result.current('apple', { returnUrl: 'com.example.shop://auth/callback' });

    const url = new URL(start.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://api.test/v3/membership/auth/social/apple');
    expect(url.searchParams.get('returnUrl')).toBe('com.example.shop://auth/callback');
    expect(url.searchParams.get('env')).toBe('TEST');
    expect(url.searchParams.get('codeChallenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(start.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('completeSocialSignInFromUrl exchanges the app-scheme callback code with the verifier and stores the JWT', async () => {
    const { fetch, norbix, baseQuery } = client(tokenAnswer);
    const result = await run(baseQuery, auth, 'completeSocialSignInFromUrl', {
      callbackUrl: 'com.example.shop://auth/callback?code=c1&provider=apple',
      codeVerifier: 'v'.repeat(43),
    });

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.test/v3/membership/auth/social/apple/exchange');
    expect(JSON.parse(init?.body as string)).toEqual({ code: 'c1', codeVerifier: 'v'.repeat(43) });
    expect(result).toMatchObject({ data: { kind: 'signedIn', provider: 'apple' } });
    expect(norbix.getConfig().bearerToken).toBe('a.b.c');
  });

  it('completeSocialSignInFromUrl hands an error back without a request', async () => {
    const { fetch, baseQuery } = client(tokenAnswer);
    const result = await run(baseQuery, auth, 'completeSocialSignInFromUrl', {
      callbackUrl: 'com.example.shop://auth/callback?error=access_denied&provider=google',
      codeVerifier: 'v'.repeat(43),
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(result).toMatchObject({ data: { kind: 'error', error: 'access_denied' } });
  });
});
