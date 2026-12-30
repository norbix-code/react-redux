// Full coverage of `norbix.api.public` (1 endpoint).
// Admin-Portal PUBLIC (unauthenticated) read: the project config.
import type { Norbix } from '@norbix.ai/ts';

import type { Builder } from '../index.js';
import type { Arg, Result } from '../types.js';

type GetPublicConfig = Norbix['api']['public']['getPublicProjectConfig'];

/**
 * `api.public` — the unauthenticated, project-scoped read used by the Admin
 * Portal before sign-in. A query (cacheable GET); it carries no secrets: the
 * brand and the sign-in options are always public.
 *
 * Cached under the `Config` tag — the project config rarely changes per
 * session, and a project settings change in Cloud would invalidate it.
 */
export const apiPublic = (b: Builder) => ({
  getPublicProjectConfig: b.query<Result<GetPublicConfig>, Arg<GetPublicConfig>>({
    query: (args) => (norbix) => norbix.api.public.getPublicProjectConfig(args),
    providesTags: [{ type: 'Config', id: 'PUBLIC' }],
  }),
});
