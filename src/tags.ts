// How schematics are described: attributes, which have a header line each, and tags, which are free to
// choose. Every attribute is also a filter when browsing.

export const ATTRIBUTES = ["category", "layout", "author"] as const;
export type Attribute = (typeof ATTRIBUTES)[number];
export type Attributes = Partial<Record<Attribute, string[]>>;

/** The values that `layout:` can have. The other attributes take any value. */
export const LAYOUTS = ["vertical", "horizontal", "3d"];

const tidy = (text: string) => text.trim().replace(/\s+/g, " ");
const unique = (list: string[]) => [...new Set(list.map(tidy).filter(Boolean))];

/** Reads a `tags:` line, in which capitals do not matter. */
export const readTags = (text: string) => unique(text.toLowerCase().split(","));

/** Reads the line of an attribute. Only authors are names, and can be with several. */
export const readAttribute = (name: Attribute, text: string) =>
  unique(name === "author" ? text.split(",") : [text.toLowerCase()]);

const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

export const attributeTitle = (name: Attribute) => capital(name);
export const attributeLabel = (name: Attribute, value: string) =>
  name === "author" ? value : value === "3d" ? "3D" : capital(value);
