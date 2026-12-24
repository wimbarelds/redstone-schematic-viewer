// The account on the server, and a copy of its library that is there at once on the next visit, also
// when the server is not.
import type { Library, Provider, SharedPage } from "./shared";

const env = import.meta.env as { DEV?: boolean; VITE_API_URL?: string };
/** Where the server is. Without one there are no accounts, only the browser to save in. */
const API = (env.VITE_API_URL ?? (env.DEV ? "http://localhost:8787" : "")).replace(/\/+$/, "");
export const isOnline = API !== "";

interface Account extends Library {
  token: string;
}

const ACCOUNT_KEY = "rsv-account-v1";
const SIGN_IN_KEY = "rsv-sign-in";

function read(): Account | undefined {
  if (!isOnline) return undefined;
  try {
    const saved = JSON.parse(localStorage.getItem(ACCOUNT_KEY)!) as Account | null;
    return saved?.token && saved.user && saved.own && saved.added ? saved : undefined;
  } catch {
    return undefined;
  }
}

let current = read();
const listeners = new Set<() => void>();

export const account = (): Library | undefined => current;
export const onAccountChange = (listener: () => void) => void listeners.add(listener);

function set(next: Account | undefined) {
  const same = JSON.stringify(next) === JSON.stringify(current);
  current = next;
  try {
    if (next) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(next));
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // No room or no storage, so it is fetched again on the next visit.
  }
  if (!same) for (const listener of listeners) listener();
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = current?.token;
  let response: Response;
  try {
    response = await fetch(API + path, {
      method,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("The server could not be reached. Try again in a moment.");
  }
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 401 && token && token === current?.token) set(undefined);
  if (!response.ok) throw new Error(data.error ?? `The server had a problem (${response.status}).`);
  return data;
}

/** Changes the library on the server, which answers with all of it. */
async function change(method: string, path: string, body?: unknown) {
  const token = current?.token;
  if (!token) throw new Error("Sign in first.");
  const library = await request<Library>(method, path, body);
  if (current?.token === token) set({ ...library, token });
}

export const refreshLibrary = () => change("GET", "/me");
export const saveOnline = (path: string, text: string) =>
  change("PUT", "/me/schematics", { path, text });
export const removeOnline = (path: string) =>
  change("DELETE", `/me/schematics?${new URLSearchParams({ path })}`);
export const addOnline = (path: string) => change("PUT", "/me/added", { path });
export const removeAdded = (path: string) =>
  change("DELETE", `/me/added?${new URLSearchParams({ path })}`);

export const listShared = (q: string, after = "") =>
  request<SharedPage>("GET", `/schematics?${new URLSearchParams({ q, after })}`);
export const getShared = (path: string) =>
  request<SharedPage>("GET", `/schematics?${new URLSearchParams({ path })}`);

export const getProviders = async () =>
  (await request<{ providers: Provider[] }>("GET", "/")).providers;

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

interface SignIn {
  verifier: string;
  /** The text in the editor and the address, to come back to. */
  text: string;
  hash: string;
}

/** Leaves the app to sign in. `text` is what is in the editor. */
export async function signIn(provider: Provider, text: string, name = "") {
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const pending: SignIn = { verifier, text, hash: location.hash };
  sessionStorage.setItem(SIGN_IN_KEY, JSON.stringify(pending));
  const query = new URLSearchParams({
    challenge: hex(new Uint8Array(digest)),
    return: location.origin + location.pathname,
    ...(name && { name }),
  });
  location.href = `${API}/auth/${provider}?${query}`;
}

/**
 * Finishes signing in, if this visit is the way back from that. Puts the address back as it was, and
 * returns the text to go on with and what went wrong, if anything.
 */
export async function finishSignIn(): Promise<{ text?: string; problem?: string } | undefined> {
  const [, code] = location.hash.match(/^#\/signed-in\/(\w+)$/) ?? [];
  if (!code) return undefined;
  let pending: SignIn | undefined;
  try {
    pending = JSON.parse(sessionStorage.getItem(SIGN_IN_KEY)!) as SignIn;
    sessionStorage.removeItem(SIGN_IN_KEY);
  } catch {
    // Nothing to go back to.
  }
  history.replaceState(null, "", pending?.hash || "#/");
  const text = pending?.text;
  if (code === "cancelled") return { text };
  try {
    if (code === "failed" || !pending)
      throw new Error("Signing in did not work. Please try again.");
    const body = { code, verifier: pending.verifier };
    const { token } = await request<{ token: string }>("POST", "/session", body);
    set({ token, user: { handle: "", name: "" }, own: {}, added: {} });
    await refreshLibrary();
    return { text };
  } catch (error) {
    set(undefined);
    return { text, problem: (error as Error).message };
  }
}

export async function signOut() {
  // Signing out here works without the server as well.
  await request("DELETE", "/session").catch(() => undefined);
  set(undefined);
}

export async function deleteAccount() {
  await request("DELETE", "/me");
  set(undefined);
}
