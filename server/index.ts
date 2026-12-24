// The server behind accounts and shared schematics. It runs as a Cloudflare Worker with a D1
// database, and the app works without it, only with nothing but the browser to save in.
import { PROVIDERS, type Provider } from "../src/online/shared";
import {
  accountOf,
  allowsOrigin,
  closeSession,
  endSignIn,
  openSession,
  providersOf,
  startSignIn,
  type Env,
} from "./auth";
import { HttpError } from "./http";
import {
  addShared,
  getLibrary,
  getShared,
  listShared,
  removeAdded,
  removeSchematic,
  saveSchematic,
} from "./library";

const isProvider = (name: string): name is Provider =>
  (PROVIDERS as readonly string[]).includes(name);

async function bodyOf(request: Request) {
  try {
    const body = (await request.json()) as unknown;
    if (body && typeof body === "object") return body as Record<string, unknown>;
  } catch {
    // Answered below.
  }
  throw new HttpError(400, "The request could not be read.");
}

/** What to answer with, as JSON. */
async function answer(request: Request, env: Env, url: URL): Promise<unknown> {
  const db = env.DB;
  const path = url.searchParams.get("path") ?? "";
  switch (`${request.method} ${url.pathname}`) {
    case "GET /":
      return { providers: providersOf(env, url) };
    case "GET /schematics":
      return path
        ? getShared(db, path)
        : listShared(db, url.searchParams.get("q") ?? "", url.searchParams.get("after") ?? "");
    case "POST /session": {
      const { code, verifier } = await bodyOf(request);
      return { token: await openSession(env, code, verifier) };
    }
    case "DELETE /session":
      await closeSession(env, request);
      return {};
  }

  const user = await accountOf(env, request);
  switch (`${request.method} ${url.pathname}`) {
    case "GET /me":
      break;
    case "DELETE /me":
      await db.prepare("DELETE FROM users WHERE id = ?").bind(user.id).all();
      return {};
    case "PUT /me/schematics": {
      const { path, text } = await bodyOf(request);
      await saveSchematic(db, user, path, text);
      break;
    }
    case "DELETE /me/schematics":
      await removeSchematic(db, user, path);
      break;
    case "PUT /me/added":
      await addShared(db, user, (await bodyOf(request)).path);
      break;
    case "DELETE /me/added":
      await removeAdded(db, user, path);
      break;
    default:
      throw new HttpError(404, "There is nothing here.");
  }
  // Every change answers with the library as it is now.
  return getLibrary(db, user);
}

export async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin",
  });
  const origin = request.headers.get("Origin");
  if (origin && allowsOrigin(env, url, origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

  const signIn = url.pathname.match(/^\/auth\/([a-z]+)(\/callback)?$/);
  try {
    if (signIn && request.method === "GET" && isProvider(signIn[1]))
      return await (signIn[2] ? endSignIn : startSignIn)(env, url, signIn[1]);
    return Response.json(await answer(request, env, url), { headers });
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    const { status, message } =
      error instanceof HttpError ? error : new HttpError(500, "The server had a problem.");
    // People see these pages, as signing in leaves the app.
    if (signIn) return new Response(message, { status, headers });
    return Response.json({ error: message }, { status, headers });
  }
}

export default { fetch: handle };
