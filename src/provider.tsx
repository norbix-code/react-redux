import type { Norbix } from '@norbix.ai/ts';
import { createContext, useContext, useMemo, type ReactNode } from 'react';

/**
 * React context that carries the live Norbix client. Used by `useNorbix()` and
 * by `createNorbixApi`'s default `getClient` resolver.
 *
 * NOTE: this context only stores the client. The RTK Query API slice still
 * lives in your Redux store — `<NorbixProvider>` does **not** replace
 * `<Provider store={store}>`. You wrap with both.
 */
const NorbixContext = createContext<Norbix | null>(null);

export interface NorbixProviderProps {
  /** The Norbix SDK client instance. Construct it once at app startup. */
  client: Norbix;
  /**
   * Language to ask for (`lt`, `lt-LT, en;q=0.8`), set on the client with
   * `client.setLanguage(...)` so every hook's request carries it as
   * `Accept-Language`. Omit it to leave the client's own setting alone.
   * Cached results do not know the language they were read in: after a
   * change, refetch with `dispatch(norbixApi.util.resetApiState())`.
   */
  language?: string;
  children?: ReactNode;
}

/**
 * Make the Norbix client available to descendant components and to any
 * RTK Query API created via `createNorbixApi(() => useNorbix())` style
 * resolvers.
 *
 * @example
 * ```tsx
 * const norbix = new Norbix({ apiKey, projectId });
 * const norbixApi = createNorbixApi(() => norbix);
 *
 * const store = configureStore({
 *   reducer: { [norbixApi.reducerPath]: norbixApi.reducer },
 *   middleware: (gDM) => gDM().concat(norbixApi.middleware),
 * });
 *
 * function App() {
 *   return (
 *     <Provider store={store}>
 *       <NorbixProvider client={norbix}>
 *         <Routes />
 *       </NorbixProvider>
 *     </Provider>
 *   );
 * }
 * ```
 */
export function NorbixProvider({ client, language, children }: NorbixProviderProps) {
  // Stable identity: re-render only when the client identity actually changes.
  const value = useMemo(() => client, [client]);
  // Set during render (not in an effect) so the first queries of the
  // children already go out with the language.
  if (language !== undefined && client.getLanguage() !== language) {
    client.setLanguage(language || undefined);
  }
  return <NorbixContext.Provider value={value}>{children}</NorbixContext.Provider>;
}

/**
 * Read the Norbix client from context. Throws if used outside `<NorbixProvider>`.
 *
 * Useful for code that wants the typed SDK directly — for example, a one-off
 * call inside an effect, or a non-Redux feature like `client.login(...)`:
 *
 * ```tsx
 * function LoginButton() {
 *   const norbix = useNorbix();
 *   return <button onClick={() => norbix.login({ userName, password })}>Sign in</button>;
 * }
 * ```
 */
export function useNorbix(): Norbix {
  const client = useContext(NorbixContext);
  if (!client) {
    throw new Error(
      '@norbix.ai/react-redux: useNorbix() must be called inside <NorbixProvider client={...}>.',
    );
  }
  return client;
}

/**
 * Optional non-throwing variant. Returns `null` when not inside a provider.
 * Useful for SSR / fallback rendering paths.
 */
export function useOptionalNorbix(): Norbix | null {
  return useContext(NorbixContext);
}

/**
 * The URL that starts a project social sign-in, from the client in context:
 * `norbix.api.auth.socialSignInUrl(provider, options)`. Not a request: put it
 * on a link, or `window.location.assign(url)`. The return page then calls
 * `useCompleteSocialSignInMutation`.
 */
export function useSocialSignInUrl(
  provider: Parameters<Norbix['api']['auth']['socialSignInUrl']>[0],
  options?: Parameters<Norbix['api']['auth']['socialSignInUrl']>[1],
): string {
  return useNorbix().api.auth.socialSignInUrl(provider, options);
}

/**
 * Native apps (React Native / Expo): a function that begins a social sign-in —
 * `norbix.api.auth.beginSocialSignIn(provider, { returnUrl, env })` → `{ url, codeVerifier }`.
 * Open `url` in the system browser auth session (`expo-web-browser`
 * `openAuthSessionAsync`), keep `codeVerifier` in memory, and pass both to
 * `useCompleteSocialSignInFromUrlMutation` when the app's callback opens.
 * `returnUrl` is the app link, saved in Membership → App return addresses.
 */
export function useBeginSocialSignIn(): Norbix['api']['auth']['beginSocialSignIn'] {
  const norbix = useNorbix();
  return (provider, options) => norbix.api.auth.beginSocialSignIn(provider, options);
}
