// Signing in through Discord or GitHub.
//
// The app makes up a secret and sends its hash along. The provider sends people back here with who
// they are, and they return to the app with a short-lived code. Only the browser that has the
// secret can trade that code for a session, so a link with a code in it is of no use to others.
import { PROVIDERS, type Provider } from "../src/online/shared";
import type { Database } from "./db";
import { HttpError } from "./http";
import type { Account } from "./library";

export interface Env {
  DB: Database;
  /** The addresses of the app, separated by commas, such as "https://name.github.io/app/". */
  SITES?: string;
  DISCORD_ID?: string;
  DISCORD_SECRET?: string;
  GITHUB_ID?: string;
  GITHUB_SECRET?: string;
  /** "1" to offer test accounts, which works on your own computer only. */
  DEV_LOGIN?: string;
}

interface Person {
  id: string;
  username: string;
  name: string;
}

interface Service {
  authorize: string;
  scope: string;
  token: string;
  person: string;
  read(data: Record<string, unknown>): Person;
}

// Neither is asked for an email address.
const SERVICES: Record<Exclude<Provider, "dev">, Service> = {
  discord: {
    authorize: "https://discord.com/oauth2/authorize",
    scope: "identify",
    token: "https://discord.com/api/oauth2/token",
    person: "https://discord.com/api/users/@me",
    read: ({ id, username, global_name: name }) => ({
      id: String(id),
      username: String(username),
      name: String(name || username),
    }),
  },
  github: {
    authorize: "https://github.com/login/oauth/authorize",
    scope: "",
    token: "https://github.com/login/oauth/access_token",
    person: "https://api.github.com/user",
    read: ({ id, login, name }) => ({
      id: String(id),
      username: String(login),
      name: String(name || login),
    }),
  },
};

const MINUTE = 60_000;
const SESSION = 180 * 24 * 60 * MINUTE;

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (text: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));

const isLocal = (url: URL) => url.hostname === "localhost" || url.hostname === "127.0.0.1";
const testing = (env: Env, server: URL) => env.DEV_LOGIN === "1" && isLocal(server);

const keysOf = (env: Env, provider: Exclude<Provider, "dev">) =>
  provider === "discord"
    ? { id: env.DISCORD_ID, secret: env.DISCORD_SECRET }
    : { id: env.GITHUB_ID, secret: env.GITHUB_SECRET };

export const providersOf = (env: Env, server: URL) =>
  PROVIDERS.filter((provider) => {
    if (provider === "dev") return testing(env, server);
    const { id, secret } = keysOf(env, provider);
    return id && secret;
  });

const sites = (env: Env) =>
  (env.SITES ?? "")
    .split(",")
    .map((site) => site.trim())
    .filter(Boolean);

/** Whether a page at this origin may use the server. */
export const allowsOrigin = (env: Env, server: URL, origin: string) =>
  sites(env).some((site) => new URL(site).origin === origin) ||
  (testing(env, server) && URL.canParse(origin) && isLocal(new URL(origin)));

function returnAddress(env: Env, server: URL, to: string | null) {
  if (to && URL.canParse(to)) {
    const url = new URL(to);
    const page = url.origin + url.pathname;
    if (sites(env).includes(page) || (testing(env, server) && isLocal(url))) return page;
  }
  throw new HttpError(400, "Signing in has to start from the app.");
}

const redirect = (to: string) =>
  new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store" } });

const callbackOf = (server: URL, provider: Provider) =>
  `${server.origin}/auth/${provider}/callback`;

/** Sends people to the provider. */
export async function startSignIn(env: Env, url: URL, provider: Provider) {
  if (!providersOf(env, url).includes(provider)) throw new HttpError(404, "Unknown sign-in.");
  const to = returnAddress(env, url, url.searchParams.get("return"));
  const challenge = url.searchParams.get("challenge") ?? "";
  if (!/^[0-9a-f]{64}$/.test(challenge)) throw new HttpError(400, "Signing in has to start anew.");

  const now = Date.now();
  await env.DB.prepare("DELETE FROM logins WHERE expires_at < ?").bind(now).all();
  if (provider === "dev") {
    const username = url.searchParams.get("name") || "Steve";
    return finish(env, provider, { id: username, username, name: username }, challenge, to);
  }
  const state = secret();
  await env.DB.prepare(
    "INSERT INTO logins (key, challenge, return_to, provider, expires_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(await hash(state), challenge, to, provider, now + 10 * MINUTE)
    .all();
  const service = SERVICES[provider];
  const target = new URL(service.authorize);
  target.search = new URLSearchParams({
    response_type: "code",
    client_id: keysOf(env, provider).id!,
    redirect_uri: callbackOf(url, provider),
    state,
    ...(service.scope && { scope: service.scope }),
  }).toString();
  return redirect(target.href);
}

/** Where the provider sends people back to. */
export async function endSignIn(env: Env, url: URL, provider: Provider) {
  if (provider === "dev" || !providersOf(env, url).includes(provider))
    throw new HttpError(404, "Unknown sign-in.");
  const login = await env.DB.prepare(
    "DELETE FROM logins WHERE key = ? AND provider = ? AND user_id IS NULL AND expires_at > ? RETURNING challenge, return_to",
  )
    .bind(await hash(url.searchParams.get("state") ?? ""), provider, Date.now())
    .first<{ challenge: string; return_to: string }>();
  if (!login) throw new HttpError(400, "That took too long. Go back to the app and try again.");
  const code = url.searchParams.get("code");
  // No code when they pressed Cancel.
  if (!code) return redirect(`${login.return_to}#/signed-in/cancelled`);
  try {
    const person = await identify(env, url, provider, code);
    return await finish(env, provider, person, login.challenge, login.return_to);
  } catch (error) {
    console.error(error);
    return redirect(`${login.return_to}#/signed-in/failed`);
  }
}

async function identify(env: Env, url: URL, provider: Exclude<Provider, "dev">, code: string) {
  const service = SERVICES[provider];
  const { id, secret } = keysOf(env, provider);
  const headers = { Accept: "application/json", "User-Agent": "redstone-schematic-viewer" };
  const answer = await fetch(service.token, {
    method: "POST",
    headers,
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: id!,
      client_secret: secret!,
      redirect_uri: callbackOf(url, provider),
      code,
    }),
  });
  const { access_token: token } = (await answer.json()) as { access_token?: string };
  if (!token) throw new Error(`${provider} gave no token (${answer.status})`);
  const person = await fetch(service.person, {
    headers: { ...headers, Authorization: `Bearer ${token}` },
  });
  if (!person.ok) throw new Error(`${provider} did not say who it is (${person.status})`);
  return service.read((await person.json()) as Record<string, unknown>);
}

async function finish(env: Env, provider: Provider, person: Person, challenge: string, to: string) {
  const user = await findOrCreate(env.DB, provider, person);
  const code = secret();
  await env.DB.prepare(
    "INSERT INTO logins (key, challenge, return_to, provider, user_id, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(await hash(code), challenge, to, provider, user, Date.now() + 2 * MINUTE)
    .all();
  return redirect(`${to}#/signed-in/${code}`);
}

async function findOrCreate(db: Database, provider: Provider, person: Person) {
  const name = person.name.trim().slice(0, 60) || person.username;
  const find = () =>
    db
      .prepare("UPDATE users SET name = ? WHERE provider = ? AND provider_id = ? RETURNING id")
      .bind(name, provider, person.id)
      .first<{ id: number }>();
  const known = await find();
  if (known) return known.id;

  const base =
    person.username
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 30) || "player";
  for (let n = 1; n < 1000; n++) {
    const made = await db
      .prepare(
        `INSERT INTO users (provider, provider_id, handle, name, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING RETURNING id`,
      )
      .bind(provider, person.id, n === 1 ? base : `${base}-${n}`, name, Date.now())
      .first<{ id: number }>();
    // The conflict is over the handle, or over the person if they signed in twice at once.
    const user = made ?? (await find());
    if (user) return user.id;
  }
  throw new Error(`No handle left for "${base}"`);
}

/** Trades the code for a session, for the browser that started signing in. */
export async function openSession(env: Env, code: unknown, verifier: unknown) {
  const login = await env.DB.prepare(
    "DELETE FROM logins WHERE key = ? AND challenge = ? AND user_id IS NOT NULL AND expires_at > ? RETURNING user_id",
  )
    .bind(await hash(String(code)), await hash(String(verifier)), Date.now())
    .first<{ user_id: number }>();
  if (!login) throw new HttpError(400, "Signing in did not work. Please try again.");
  const token = secret();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(
      await hash(token),
      login.user_id,
      Date.now() + SESSION,
    ),
  ]);
  return token;
}

const tokenOf = (request: Request) =>
  request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";

export async function accountOf(env: Env, request: Request): Promise<Account> {
  const user = await env.DB.prepare(
    "SELECT u.id, u.handle, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
  )
    .bind(await hash(tokenOf(request)), Date.now())
    .first<Account>();
  if (!user) throw new HttpError(401, "You are signed out. Please sign in again.");
  return user;
}

export async function closeSession(env: Env, request: Request) {
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
    .bind(await hash(tokenOf(request)))
    .all();
}
