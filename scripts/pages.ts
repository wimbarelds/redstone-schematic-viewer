// Makes an HTML file for each page of the app, as GitHub Pages only serves files that exist. They all load the
// same app, but each has a title and a description of its own, for search engines and where a link is shared.
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Plugin } from "vite-plus";
import { parseDocument } from "../src/language/parser";
import { HELP_TOPICS } from "../src/panels/help-content";

const APP = "Redstone TextSchematics";
const ABOUT =
  "Minecraft redstone builds written as plain text. Browse them, see them in 3D, change them and make your own.";

interface PageInfo {
  /** The address and the name of the file, without ".html". */
  path: string;
  title?: string;
  description: string;
}

/** As much of the first paragraph as fits where links are shown. */
function shorten(text: string) {
  const line = text
    .trim()
    .split(/\n\s*\n/)[0]
    .replace(/\s+/g, " ");
  return line.length > 200 ? `${line.slice(0, line.lastIndexOf(" ", 199))}…` : line;
}

function schematicPage(path: string, text: string): PageInfo {
  const { title = path, variant, tier, attributes, description } = parseDocument(text);
  const by = attributes.author?.length ? ` by ${attributes.author.join(" and ")}` : "";
  return {
    path,
    title: variant ? `${title}, ${variant}` : title,
    description: shorten(
      description ??
        `A Minecraft redstone ${tier ?? "build"}${by}. See it in 3D, and read or change it as text.`,
    ),
  };
}

export function listPages(): PageInfo[] {
  const folder = resolve(import.meta.dirname, "../schematics");
  const schematics = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".txt"))
    .map((file) =>
      schematicPage(
        file.replaceAll("\\", "/").replace(/\.txt$/, ""),
        readFileSync(join(folder, file), "utf8"),
      ),
    );
  return [
    { path: "index", description: ABOUT },
    { path: "browse", title: "Browse", description: ABOUT },
    { path: "viewer", title: "Viewer", description: ABOUT },
    // The Composer was a page of its own, which links can still go to.
    { path: "compose", title: "Build", description: ABOUT },
    // For what people share, which is after the question mark.
    { path: "community", title: "Community", description: "Redstone builds that people share." },
    // For every address without a file, such as one with a slash at the end or a schematic that has moved.
    { path: "404", description: ABOUT },
    {
      path: "help",
      title: "Help",
      description: "How to read and write a redstone build as text, step by step.",
    },
    ...HELP_TOPICS.map(({ id, title, lead }) => ({
      path: `help/${id}`,
      title: `${title} · Help`,
      description: shorten(lead.replaceAll("`", "")),
    })),
    ...schematics,
  ];
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page of the app with the title and description of one of its pages. */
export function pageHtml(html: string, { path, title, description }: PageInfo) {
  const name = escape(title ? `${title} · ${APP}` : APP);
  const about = escape(description);
  const head = `<title>${name}</title>
    <meta name="description" content="${about}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${APP}" />
    <meta property="og:title" content="${name}" />
    <meta property="og:description" content="${about}" />`;
  const page = html.replace(/<title>.*?<\/title>/, () => head);
  // The help draws no blocks.
  return /^help\b/.test(path)
    ? page.replace(/\s*<link rel="preload"[^>]*as="image"[^>]*>/, "")
    : page;
}

export function pages(): Plugin {
  return {
    name: "pages",
    apply: "build",
    async writeBundle({ dir }) {
      const html = await readFile(join(dir!, "index.html"), "utf8");
      await Promise.all(
        listPages().map(async (page) => {
          const file = join(dir!, `${page.path}.html`);
          await mkdir(dirname(file), { recursive: true });
          await writeFile(file, pageHtml(html, page));
        }),
      );
    },
  };
}
