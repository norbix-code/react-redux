/* global Response, RequestInit */
import { Norbix } from '@norbix.ai/ts';
import { describe, expect, it, vi } from 'vitest';

import { createNorbixBaseQuery } from '../src/baseQuery.js';
import { serializeNorbixError } from '../src/errors.js';
import { apiAuth } from '../src/hooks/api/auth.js';

/**
 * The second sign-in step of a project that asks for an e-mailed code after the
 * password (gateway docs/tasks/enduser-signin-email-code.md). The hooks drive
 * the real `@norbix.ai/ts` client with a fake fetch; the bodies are the
 * gateway's recorded answers.
 */
const CODE_NEEDED = {
  responseStatus: {
    errorCode: 'CM-ERRORS-MEMBERSHIP-USERS-055',
    message: 'A sign-in code was sent to to•••@bookclub.example. Enter it to finish signing in.',
    stackTrace: '\n',
    meta: { method: 'EmailCode', sentTo: 'to•••@bookclub.example' },
  },
};

function fakeBuilder() {
  return {
    query: (def: Record<string, unknown>) => def,
    mutation: (def: Record<string, unknown>) => def,
  } as never;
}

type Def = { query: (args: unknown) => (norbix: unknown) => unknown };
const endpoints = apiAuth(fakeBuilder()) as unknown as Record<string, Def>;

function client(status: number, body: unknown) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  const norbix = new Norbix(
    {
      projectId: 'pr_1',
      baseUrl: { api: 'https://api.test', hub: 'https://hub.test' },
      fetch: fetch as never,
    },
    { envSource: {} },
  );
  return { fetch, norbix, baseQuery: createNorbixBaseQuery(() => norbix) };
}

const run = (baseQuery: ReturnType<typeof createNorbixBaseQuery>, name: string, args?: unknown) =>
  baseQuery(endpoints[name]!.query(args) as never, {} as never, {});

describe('useLoginMutation and the sign-in code', () => {
  it('a right password without a code: the error says "code needed" and where the code went', async () => {
    const { fetch, baseQuery } = client(401, CODE_NEEDED);

    const result = (await run(baseQuery, 'login', {
      userName: 'tom.baker@bookclub.example',
      password: 'pw',
    })) as { error: ReturnType<typeof serializeNorbixError> };

    expect(result.error).toMatchObject({
      status: 401,
      code: 'CM-ERRORS-MEMBERSHIP-USERS-055',
      message: 'A sign-in code was sent to to•••@bookclub.example. Enter it to finish signing in.',
      signInCode: { kind: 'codeNeeded', method: 'EmailCode', sentTo: 'to•••@bookclub.example' },
    });
    // The error is stored in Redux: it must be plain JSON.
    expect(JSON.parse(JSON.stringify(result.error))).toEqual(result.error);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['056', 'wrongCode'],
    ['057', 'locked'],
    ['058', 'tooManyCodes'],
    ['059', 'cannotSend'],
  ])('%s is %s', async (number, kind) => {
    const { baseQuery } = client(401, {
      responseStatus: { errorCode: `CM-ERRORS-MEMBERSHIP-USERS-${number}`, message: 'Why.' },
    });

    const result = (await run(baseQuery, 'login', { userName: 'tom', password: 'pw' })) as {
      error: ReturnType<typeof serializeNorbixError>;
    };

    expect(result.error.signInCode).toEqual({ kind });
  });

  it('a wrong password has no sign-in code step', async () => {
    const { baseQuery } = client(401, {
      responseStatus: { errorCode: 'Unauthorized', message: 'Invalid Username or Password' },
    });

    const result = (await run(baseQuery, 'login', { userName: 'tom', password: 'nope' })) as {
      error: ReturnType<typeof serializeNorbixError>;
    };

    expect(result.error.status).toBe(401);
    expect('signInCode' in result.error).toBe(false);
  });

  it('the second call carries the code in meta.signInCode and signs in', async () => {
    const { fetch, norbix, baseQuery } = client(200, { bearerToken: 'h.p.s', userId: 'usr_1' });

    const result = await run(baseQuery, 'login', {
      userName: 'tom',
      password: 'pw',
      meta: { signInCode: '123456' },
    });

    expect(result).toEqual({ data: { bearerToken: 'h.p.s', userId: 'usr_1' } });
    expect(JSON.parse(fetch.mock.calls[0]![1]?.body as string)).toMatchObject({
      userName: 'tom',
      password: 'pw',
      meta: { signInCode: '123456' },
    });
    expect(norbix.getConfig().bearerToken).toBe('h.p.s');
  });
});

describe('serializeNorbixError and the sign-in code', () => {
  it('takes kind, method and sentTo from an SDK error that names them itself', () => {
    const out = serializeNorbixError({
      status: 401,
      code: 'CM-ERRORS-MEMBERSHIP-USERS-055',
      message: 'A code was sent.',
      kind: 'codeNeeded',
      method: 'EmailCode',
      sentTo: 'an•••@example.com',
    });

    expect(out.signInCode).toEqual({
      kind: 'codeNeeded',
      method: 'EmailCode',
      sentTo: 'an•••@example.com',
    });
  });

  it('the same code with another status is not a sign-in step', () => {
    const out = serializeNorbixError({
      status: 400,
      code: 'CM-ERRORS-MEMBERSHIP-USERS-055',
      message: 'x',
    });
    expect(out.signInCode).toBeUndefined();
  });
});
