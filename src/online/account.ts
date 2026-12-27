// The account on the server, and a copy of its library that is there at once on the next visit, also
// when the server is not.
import { currentAddress, schematicAddress } from "../ui/route";
import { ONLINE_PROXY, type Library, type Provider, type SharedPage } from "./shared";

const env = import.meta.env as { DEV?: boolean; VITE_API_URL?: string };
/** Where the server is. Without one there are no accounts, only the browser to save in. */
const API = (env.VITE_API_URL ?? (env.DEV ? ONLINE_PROXY : "")).replace(/\/+$/, "");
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

/** What is in the editor, and the path of the schematic that it is of, if any. */
export interface OpenText {
  text: string;
  path?: string;
}

interface SignIn {
  verifier: string;
  /** What was open and the address, to come back to. */
  open: OpenText;
  address: string;
}

let isLeaving = false;

/** Leaves the app to sign in. */
export async function signIn(provider: Provider, open: OpenText, name = "") {
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const pending: SignIn = { verifier, open, address: currentAddress() };
  sessionStorage.setItem(SIGN_IN_KEY, JSON.stringify(pending));
  const query = new URLSearchParams({
    challenge: hex(new Uint8Array(digest)),
    // The server only knows the main page, which then goes on to the one that this started from.
    return: location.origin + import.meta.env.BASE_URL,
    ...(name && { name }),
  });
  isLeaving = true;
  // Whoever comes back with the Back button finds this same page, and can leave it for something else.
  window.addEventListener("beforeunload", () => setTimeout(() => (isLeaving = false)), {
    once: true,
  });
  location.href = `${API}/auth/${provider}?${query}`;
}

/** Whether this page is being left for signing in. */
export const isSigningIn = () => isLeaving;

/**
 * Finishes signing in, if this visit is the way back from that. Puts the address back as it was, and
 * returns what to go on with and what went wrong, if anything.
 */
export async function finishSignIn(): Promise<{ open?: OpenText; problem?: string } | undefined> {
  const [, code] = location.hash.match(/^#\/signed-in\/(\w+)$/) ?? [];
  if (!code) return undefined;
  let pending: SignIn | undefined;
  try {
    pending = JSON.parse(sessionStorage.getItem(SIGN_IN_KEY)!) as SignIn;
    sessionStorage.removeItem(SIGN_IN_KEY);
  } catch {
    // Nothing to go back to.
  }
  history.replaceState(null, "", pending?.address ?? schematicAddress());
  const open = pending?.open;
  if (code === "cancelled") return { open };
  try {
    if (code === "failed" || !pending)
      throw new Error("Signing in did not work. Please try again.");
    const body = { code, verifier: pending.verifier };
    const { token } = await request<{ token: string }>("POST", "/session", body);
    set({ token, user: { handle: "", name: "" }, own: {}, added: {} });
    await refreshLibrary();
    return { open };
  } catch (error) {
    set(undefined);
    return { open, problem: (error as Error).message };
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
