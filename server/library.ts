// Reading and writing schematics.
import {
  isPath,
  MAX_SAVED,
  MAX_TEXT,
  replacePaths,
  splitPath,
  usedPaths,
  type Library,
  type Shared,
  type SharedPage,
  type Texts,
  type User,
} from "../src/online/shared";
import type { Database } from "./db";
import { HttpError } from "./http";

export interface Account extends User {
  id: number;
}

interface Row {
  owner_id: number;
  handle: string;
  name: string;
  path: string;
  text: string;
  updated_at: number;
}

const PAGE = 60;
const MAX_PARTS = 200;
const COLUMNS =
  "s.owner_id, u.handle, u.name, s.path, s.text, s.updated_at FROM schematics s JOIN users u ON u.id = s.owner_id";

const fullPath = (row: Row) => `@${row.handle}/${row.path}`;

/**
 * Makes schematics work outside of the library of who made them: paths to their own schematics get
 * their handle in front, and everything that is used comes along as `parts`.
 */
async function withParts(db: Database, rows: Row[]): Promise<SharedPage> {
  const known = new Map(rows.map((row) => [fullPath(row), row]));
  const isItem = new Set(known.keys());
  const missing = new Set<string>();
  const resolve = (row: Row, path: string) => (path[0] === "@" ? path : `@${row.handle}/${path}`);

  let level = rows;
  while (level.length && known.size - isItem.size < MAX_PARTS) {
    const wanted = new Map<string, Row>();
    for (const row of level)
      for (const path of usedPaths(row.text)) {
        const full = resolve(row, path);
        if (!known.has(full) && !missing.has(full)) wanted.set(full, row);
      }
    if (!wanted.size) break;
    const { results } = await db
      .prepare(
        `SELECT ${COLUMNS} JOIN json_each(?) j ON u.handle = j.value ->> 'handle' AND s.path = j.value ->> 'path'`,
      )
      .bind(JSON.stringify([...wanted.keys()].map((full) => splitPath(full)).filter(Boolean)))
      .all<Row>();
    for (const row of results) known.set(fullPath(row), row);

    // The original may be gone, but who used it kept a copy.
    const gone = [...wanted].filter(([full]) => !known.has(full));
    const copies = gone.length
      ? (
          await db
            .prepare(
              `SELECT a.user_id AS owner_id, a.path, a.text FROM added a
               JOIN json_each(?) j ON a.user_id = j.value ->> 'user' AND a.path = j.value ->> 'path'`,
            )
            .bind(JSON.stringify(gone.map(([path, { owner_id: user }]) => ({ user, path }))))
            .all<{ owner_id: number; path: string; text: string }>()
        ).results
      : [];
    const kept = copies.flatMap(({ path: full, text }): Row[] => {
      const { handle, path } = splitPath(full)!;
      return [{ owner_id: 0, handle, name: handle, path, text, updated_at: 0 }];
    });
    for (const row of kept) known.set(fullPath(row), row);
    for (const full of wanted.keys()) if (!known.has(full)) missing.add(full);
    level = [...results, ...kept];
  }

  const shared = (row: Row): Shared => ({
    path: fullPath(row),
    by: row.name,
    text: replacePaths(row.text, (path) =>
      known.has(resolve(row, path)) ? resolve(row, path) : path,
    ),
  });
  return {
    items: rows.map(shared),
    parts: [...known].filter(([full]) => !isItem.has(full)).map(([, row]) => shared(row)),
  };
}

/** The latest schematics of everyone, or those with all of the words in `query`. */
export async function listShared(db: Database, query: string, after: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const [time, owner, path] = after ? after.split("|") : [];
  const where = words.map(
    () => "instr(lower(s.path || ' ' || s.text || ' ' || u.handle || ' ' || u.name), ?) > 0",
  );
  const values: unknown[] = [...words];
  if (path) {
    where.push("(s.updated_at, -s.owner_id, s.path) < (?, ?, ?)");
    values.push(Number(time), -Number(owner), path);
  }
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY s.updated_at DESC, s.owner_id, s.path DESC LIMIT ${PAGE + 1}`,
    )
    .bind(...values)
    .all<Row>();
  const rows = results.slice(0, PAGE);
  const page = await withParts(db, rows);
  const last = rows.at(-1);
  if (last && results.length > PAGE) page.next = `${last.updated_at}|${last.owner_id}|${last.path}`;
  return page;
}

async function getRow(db: Database, full: string): Promise<Row> {
  const at = splitPath(full);
  const row =
    at &&
    (await db
      .prepare(`SELECT ${COLUMNS} WHERE u.handle = ? AND s.path = ?`)
      .bind(at.handle, at.path)
      .first<Row>());
  if (!row) throw new HttpError(404, `There is no schematic at "${full}".`);
  return row;
}

/** One schematic, and as its parts what it uses and its variants: those in the same folder. */
export async function getShared(db: Database, full: string): Promise<SharedPage> {
  const row = await getRow(db, full);
  const [tier, folder, variant] = row.path.split("/");
  const start = `${tier}/${folder}/`;
  const { results } = variant
    ? await db
        .prepare(
          `SELECT ${COLUMNS} WHERE s.owner_id = ? AND s.path != ? AND substr(s.path, 1, ?) = ? LIMIT ${PAGE}`,
        )
        .bind(row.owner_id, row.path, start.length, start)
        .all<Row>()
    : { results: [] };
  const { items, parts } = await withParts(db, [row, ...results]);
  return { items: items.slice(0, 1), parts: [...items.slice(1), ...parts] };
}

export async function getLibrary(db: Database, { id, handle, name }: Account): Promise<Library> {
  const texts = async (sql: string) => {
    const { results } = await db.prepare(sql).bind(id).all<{ path: string; text: string }>();
    return Object.fromEntries(results.map(({ path, text }) => [path, text])) as Texts;
  };
  const [own, added] = await Promise.all([
    texts("SELECT path, text FROM schematics WHERE owner_id = ?"),
    texts("SELECT path, text FROM added WHERE user_id = ?"),
  ]);
  return { user: { handle, name }, own, added };
}

async function assertRoom(db: Database, table: "schematics" | "added", user: number, more: number) {
  const column = table === "added" ? "user_id" : "owner_id";
  const row = await db
    .prepare(`SELECT count(*) AS count FROM ${table} WHERE ${column} = ?`)
    .bind(user)
    .first<{ count: number }>();
  if (row!.count + more > MAX_SAVED)
    throw new HttpError(409, `A library holds up to ${MAX_SAVED} schematics.`);
}

export async function saveSchematic(db: Database, user: Account, path: unknown, text: unknown) {
  if (typeof path !== "string" || !isPath(path))
    throw new HttpError(400, "The path should look like components/my-clock or builds/my-farm.");
  if (typeof text !== "string" || !text.trim()) throw new HttpError(400, "There is no text.");
  if (new TextEncoder().encode(text).length > MAX_TEXT)
    throw new HttpError(413, `A schematic can be up to ${MAX_TEXT / 1024} KB.`);
  const exists = await db
    .prepare("SELECT 1 FROM schematics WHERE owner_id = ? AND path = ?")
    .bind(user.id, path)
    .first();
  if (!exists) await assertRoom(db, "schematics", user.id, 1);
  await db
    .prepare(
      `INSERT INTO schematics (owner_id, path, text, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at`,
    )
    .bind(user.id, path, text, Date.now())
    .all();
}

export async function removeSchematic(db: Database, user: Account, path: string) {
  await db
    .prepare("DELETE FROM schematics WHERE owner_id = ? AND path = ?")
    .bind(user.id, path)
    .all();
}

/** Copies someone's schematic to a library, along with what it uses. */
export async function addShared(db: Database, user: Account, full: unknown) {
  if (typeof full !== "string") throw new HttpError(400, "Which schematic?");
  const { items, parts } = await withParts(db, [await getRow(db, full)]);
  const mine = `@${user.handle}/`;
  if (full.startsWith(mine)) throw new HttpError(400, "This one is yours already.");
  const copies = [...items, ...parts].filter(({ path }) => !path.startsWith(mine));
  await assertRoom(db, "added", user.id, copies.length);
  await db.batch(
    copies.map(({ path, text }) =>
      db
        .prepare(
          `INSERT INTO added (user_id, path, text) VALUES (?, ?, ?)
           ON CONFLICT DO UPDATE SET text = excluded.text`,
        )
        .bind(user.id, path, text),
    ),
  );
}

export async function removeAdded(db: Database, user: Account, path: string) {
  await db.prepare("DELETE FROM added WHERE user_id = ? AND path = ?").bind(user.id, path).all();
}
