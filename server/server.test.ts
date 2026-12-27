import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Library, SharedPage } from "../src/online/shared";
import type { Env } from "./auth";
import type { Database, Statement } from "./db";
import { handle } from "./index";

type Values = Array<string | number | null>;

/** D1 as far as the server uses it. */
function database(): Database {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("server/migrations/0001_init.sql", "utf8"));
  const statement = (sql: string, values: Values): Statement => ({
    bind: (...next) => statement(sql, next as Values),
    all: async <T>() => ({ results: db.prepare(sql).all(...values) as T[] }),
    first: async <T>() => (db.prepare(sql).get(...values) as T) ?? null,
  });
  return {
    prepare: (sql) => statement(sql, []),
    batch: async (all) => {
      for (const one of all) await one.all();
    },
  };
}

const SERVER = "http://localhost:8787";
const APP = "http://localhost:5173/";
let env: Env;
beforeEach(() => {
  env = { DB: database(), DEV_LOGIN: "1", SITES: "https://me.github.io/app/" };
});

const sha256 = async (text: string) =>
  Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(text))).toString("hex");

async function call<T = Library>(method: string, path: string, token = "", body?: unknown) {
  const response = await handle(
    new Request(SERVER + path, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    }),
    env,
  );
  return { status: response.status, data: (await response.json()) as T & { error?: string } };
}

const codeIn = (response: Response) => response.headers.get("Location")!.split("#/signed-in/")[1];
async function start(name: string, verifier: string) {
  const query = new URLSearchParams({ name, return: APP, challenge: await sha256(verifier) });
  return handle(new Request(`${SERVER}/auth/dev?${query}`), env);
}
async function signIn(name: string) {
  const code = codeIn(await start(name, "secret"));
  const { data } = await call<{ token: string }>("POST", "/session", "", {
    code,
    verifier: "secret",
  });
  return data.token;
}
const save = (token: string, path: string, text: string) =>
  call("PUT", "/me/schematics", token, { path, text });

describe("signing in", () => {
  it("gives a session only to the browser that started, and only once", async () => {
    const code = codeIn(await start("Steve", "mine"));
    const trade = (verifier: string) => call("POST", "/session", "", { code, verifier });
    expect((await trade("other")).status).toBe(400);
    expect((await trade("mine")).status).toBe(200);
    expect((await trade("mine")).status).toBe(400);
  });

  it("returns to the app only", async () => {
    const query = `challenge=${"0".repeat(64)}&return=https://evil.example/`;
    const response = await handle(new Request(`${SERVER}/auth/dev?${query}`), env);
    expect(response.status).toBe(400);
  });

  it("has test accounts on your own computer only", async () => {
    const request = new Request("https://api.example/auth/dev?name=Steve");
    expect((await handle(request, env)).status).toBe(404);
  });

  it("goes through Discord", async () => {
    env = { ...env, DISCORD_ID: "id", DISCORD_SECRET: "secret" };
    const query = new URLSearchParams({ return: APP, challenge: await sha256("mine") });
    const there = await handle(new Request(`${SERVER}/auth/discord?${query}`), env);
    const target = new URL(there.headers.get("Location")!);
    expect(target.origin).toBe("https://discord.com");
    expect(target.searchParams.get("scope")).toBe("identify");

    vi.stubGlobal("fetch", async (url: string) =>
      Response.json(
        url.endsWith("/token")
          ? { access_token: "t" }
          : { id: "1", username: "etho.slab", global_name: "Etho" },
      ),
    );
    const back = `${SERVER}/auth/discord/callback?code=c&state=${target.searchParams.get("state")}`;
    const done = await handle(new Request(back), env);
    const again = await handle(new Request(back), env);
    vi.unstubAllGlobals();
    expect(again.status).toBe(400);
    const { data } = await call<{ token: string }>("POST", "/session", "", {
      code: codeIn(done),
      verifier: "mine",
    });
    expect((await call("GET", "/me", data.token)).data.user).toEqual({
      handle: "etho-slab",
      name: "Etho",
    });
  });

  it("keeps handles apart, and recognises people", async () => {
    const handles = [];
    for (const name of ["Steve", "steve!", "Steve"])
      handles.push((await call("GET", "/me", await signIn(name))).data.user.handle);
    expect(handles).toEqual(["steve", "steve-2", "steve"]);
  });

  it("signs out", async () => {
    const token = await signIn("Steve");
    await call("DELETE", "/session", token);
    expect((await call("GET", "/me", token)).status).toBe(401);
  });
});

describe("libraries", () => {
  it("saves, replaces and removes", async () => {
    const steve = await signIn("Steve");
    await save(steve, "components/clock", "# One");
    const { data } = await save(steve, "components/clock", "# Two");
    expect(data.own).toEqual({ "components/clock": "# Two" });
    const after = await call("DELETE", "/me/schematics?path=components/clock", steve);
    expect(after.data.own).toEqual({});
  });

  it("turns down paths and texts that will not do", async () => {
    const steve = await signIn("Steve");
    expect((await save(steve, "clock", "# One")).status).toBe(400);
    expect((await save(steve, "components/../x", "# One")).status).toBe(400);
    expect((await save(steve, "components/clock", " ")).status).toBe(400);
    expect((await save(steve, "components/clock", "x".repeat(65_537))).status).toBe(413);
    expect((await save("", "components/clock", "# One")).status).toBe(401);
  });

  it("does not put what others make in your library until you add it", async () => {
    const [steve, alex] = [await signIn("Steve"), await signIn("Alex")];
    await save(steve, "components/clock", "# Clock");
    expect((await call("GET", "/me", alex)).data).toMatchObject({ own: {}, added: {} });
    const path = "@steve/components/clock";
    const { data } = await call("PUT", "/me/added", alex, { path });
    expect(data.added).toEqual({ [path]: "# Clock" });
  });

  it("adds a copy, with the parts it uses, that outlives the original", async () => {
    const [steve, alex] = [await signIn("Steve"), await signIn("Alex")];
    await save(steve, "components/clock", "# Clock");
    await save(steve, "builds/farm", 'imports:\n  c = "components/clock"\n  i = "components/x"');
    await call("PUT", "/me/added", alex, { path: "@steve/builds/farm" });
    await call("DELETE", "/me", steve);
    const { added } = (await call("GET", "/me", alex)).data;
    expect(added).toEqual({
      "@steve/builds/farm": 'imports:\n  c = "@steve/components/clock"\n  i = "components/x"',
      "@steve/components/clock": "# Clock",
    });

    // And a build with it still works for everyone else.
    await save(alex, "builds/base", 'imports:\n  farm = "@steve/builds/farm"');
    const { data } = await call<SharedPage>("GET", "/schematics?path=@alex/builds/base");
    expect(data.parts.map(({ path }) => path)).toContain("@steve/builds/farm");
  });
});

describe("variants", () => {
  it("come along with a schematic that is opened, but not to a library", async () => {
    const [steve, alex] = [await signIn("Steve"), await signIn("Alex")];
    await save(steve, "builds/lift/small", 'imports:\n  c = "components/clock"');
    await save(steve, "builds/lift/large", "# Lift");
    await save(steve, "builds/lift", "# Not one of them");
    await save(steve, "components/clock", "# Clock");
    await save(alex, "builds/lift/other", "# Of someone else");
    const { data } = await call<SharedPage>("GET", "/schematics?path=@steve/builds/lift/small");
    expect(data.items.map(({ path }) => path)).toEqual(["@steve/builds/lift/small"]);
    expect(data.parts.map(({ path }) => path)).toEqual([
      "@steve/builds/lift/large",
      "@steve/components/clock",
    ]);

    await call("PUT", "/me/added", alex, { path: "@steve/builds/lift/small" });
    const { added } = (await call("GET", "/me", alex)).data;
    expect(Object.keys(added).sort()).toEqual([
      "@steve/builds/lift/small",
      "@steve/components/clock",
    ]);
  });
});

describe("the community", () => {
  const list = (query = "") => call<SharedPage>("GET", `/schematics?${query}`);

  it("searches in all words", async () => {
    const steve = await signIn("Steve");
    await save(steve, "components/clock", "# Hopper clock");
    await save(steve, "components/torch", "# Torch clock");
    const { data } = await list("q=CLOCK hopper");
    expect(data.items).toEqual([
      { path: "@steve/components/clock", by: "Steve", text: "# Hopper clock" },
    ]);
    expect((await list("q=steve")).data.items).toHaveLength(2);
    expect((await list("q=%25")).data.items).toHaveLength(0);
  });

  it("comes in pages without gaps, also when saved at the same time", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const people = [await signIn("Steve"), await signIn("Alex")];
    for (let n = 0; n < 70; n++) await save(people[n % 2], `components/c${n}`, `# ${n}`);
    const first = (await list()).data;
    const second = (await list(`after=${encodeURIComponent(first.next!)}`)).data;
    vi.restoreAllMocks();
    expect(first.items).toHaveLength(60);
    expect(second.next).toBeUndefined();
    const paths = [...first.items, ...second.items].map(({ path }) => path);
    expect(new Set(paths).size).toBe(70);
  });

  it("tells browsers which sites may use it", async () => {
    const allowed = async (origin: string) =>
      (
        await handle(new Request(`${SERVER}/schematics`, { headers: { Origin: origin } }), env)
      ).headers.get("Access-Control-Allow-Origin");
    expect(await allowed("https://me.github.io")).toBe("https://me.github.io");
    expect(await allowed("https://evil.example")).toBeNull();
  });
});
