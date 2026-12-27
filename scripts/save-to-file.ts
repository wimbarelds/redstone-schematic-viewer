// Lets the app write to the schematics in this folder while you run it with `vp dev`. It is not in the built site.
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { resolve } from "node:path";
import type { Plugin } from "vite-plus";
import { isPath, MAX_TEXT, SAVE_TO_FILE } from "../src/online/shared";

/** Only the app itself, on this computer: other sites and other computers cannot write here. */
function isOwnApp({ headers, socket }: IncomingMessage) {
  const local = /^(?:::1|(?:::ffff:)?127\.0\.0\.1)$/.test(socket.remoteAddress ?? "");
  return local && headers.origin !== undefined && URL.parse(headers.origin)?.host === headers.host;
}

async function readText(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_TEXT) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function saveToFile(): Plugin {
  const folder = resolve(import.meta.dirname, "../schematics");
  const fileOf = (path: string) => resolve(folder, `${path}.txt`).replaceAll("\\", "/");
  const written = new Map<string, string>();

  return {
    name: "save-to-file",
    apply: "serve",
    configureServer({ middlewares }) {
      middlewares.use(SAVE_TO_FILE, async (request, response) => {
        const answer = (status: number, text = "") => {
          response.statusCode = status;
          response.end(text);
        };
        try {
          if (request.method !== "PUT") return answer(405, "Only PUT works here.");
          if (!isOwnApp(request)) return answer(403, "Only the app on this computer can save.");
          const path = (request.url ?? "").slice(1);
          const file = fileOf(path);
          if (!isPath(path) || !existsSync(file)) return answer(404, "There is no such file.");
          const text = await readText(request);
          if (text === undefined) return answer(413, "This schematic is too large.");
          written.set(file, text);
          await writeFile(file, text);
          answer(204);
        } catch (error) {
          answer(500, (error as Error).message);
        }
      });
    },
    // The app has the text it saved already, so the page does not have to load again.
    async hotUpdate({ file, read }) {
      if (written.has(file) && written.get(file) === (await read())) return [];
    },
  };
}
