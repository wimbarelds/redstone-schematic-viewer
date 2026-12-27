// Lets the app reach a server while you run it with `vp dev`: the test server (`vp run server`) if that
// is running, and otherwise the live one, only to look at what is shared there. It is not in the built site.
import type { IncomingMessage } from "node:http";
import type { Plugin } from "vite-plus";
import { ONLINE_PROXY } from "../src/online/shared";

const TEST = "http://127.0.0.1:8787";
const LIVE = "https://redstone-schematics.redstone-textschematics.workers.dev";

async function forward(server: string, request: IncomingMessage): Promise<Response> {
  const headers = new Headers();
  for (const name of ["authorization", "content-type"] as const) {
    const value = request.headers[name];
    if (value) headers.set(name, value);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Buffer>) chunks.push(chunk);
  return fetch(server + request.url, {
    method: request.method,
    headers,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
    // Signing in sends the browser on to another page.
    redirect: "manual",
  });
}

const isRunning = () =>
  fetch(TEST, { signal: AbortSignal.timeout(500) }).then(
    () => true,
    () => false,
  );

async function answer(request: IncomingMessage): Promise<Response> {
  if (await isRunning()) return forward(TEST, request);
  const { pathname } = new URL(request.url!, LIVE);
  if (request.method === "GET" && pathname === "/schematics") return forward(LIVE, request);
  // The live server lets nobody sign in from here.
  if (request.method === "GET" && pathname === "/") return Response.json({ providers: [] });
  const error = "The test server is not running. Start it with: vp run server";
  return Response.json({ error }, { status: 503 });
}

export function onlineProxy(): Plugin {
  return {
    name: "online-proxy",
    apply: "serve",
    configureServer({ middlewares }) {
      middlewares.use(ONLINE_PROXY, async (request, response) => {
        try {
          const { status, headers, body } = await answer(request).then(async (found) => ({
            status: found.status,
            headers: found.headers,
            body: Buffer.from(await found.arrayBuffer()),
          }));
          response.statusCode = status;
          for (const name of ["content-type", "location"]) {
            const value = headers.get(name);
            if (value) response.setHeader(name, value);
          }
          response.end(body);
        } catch (error) {
          console.error(error);
          response.statusCode = 502;
          response.end();
        }
      });
    },
  };
}
