// Makes the block models and texture atlas from misode/mcmeta ready to be drawn.
import { BlockDefinition } from "../deepslate/block-definition";
import { BlockModel } from "../deepslate/block-model";
import { BlockColors } from "../deepslate/colors";
import { Identifier } from "../deepslate/identifier";
import type { BlockFlags, Resources } from "../deepslate/resources";
import { TextureAtlas } from "../deepslate/texture-atlas";
import blockstates from "../../mcmeta/summary/assets/block_definition/data.min.json";
import blockSchemas from "../../mcmeta/summary/blocks/data.min.json";
import models from "../../mcmeta/summary/assets/model/data.min.json";
import uvMap from "../../mcmeta/atlas/packed.json";
import atlasUrl from "../../mcmeta/atlas/packed.png";
import { CARTS, cartDefinition, cartModels } from "./models/carts";
import { chestDefinitions, chestModels } from "./models/chests";
import { frameItem, type PixelsOf } from "./models/frame-items";
import { frameModel, frameVariants } from "./models/frames";
import { allMobDefinitions, allMobModels, MOBS } from "./models/mobs";
import { sheepTints } from "./models/sheep";
import { shulkerDefinition, shulkerModel, shulkerModelName } from "./models/shulker";
import { skullDefinitions, skullModels } from "./models/skulls";

type Json = Record<string, any>;
const states = blockstates as Json;
const schemas = blockSchemas as unknown as Record<
  string,
  [Record<string, string[]>, Record<string, string>]
>;

export const isBlock = (id: string) => CARTS.has(id) || MOBS.has(id) || Object.hasOwn(states, id);

let cachedBlockIds: string[] | null = null;
/** All valid Minecraft block IDs (including minecarts and mobs, which are made up), sorted alphabetically. */
export function allBlockIds(): string[] {
  return (cachedBlockIds ??= [...new Set([...Object.keys(states), ...CARTS, ...MOBS])].sort());
}

export interface BlockstateSchema {
  properties: Map<string, string[]>;
  defaults: Record<string, string>;
}

const schemaCache = new Map<string, BlockstateSchema>();
/** Returns authoritative Minecraft blockstate properties, allowed values, and defaults for a block ID. */
export function blockstateSchema(id: string): BlockstateSchema {
  const hit = schemaCache.get(id);
  if (hit) return hit;

  const entry = schemas[id];
  const properties = new Map<string, string[]>();
  const defaults: Record<string, string> = {};

  if (entry) {
    const [propMap, defMap] = entry;
    for (const [k, vals] of Object.entries(propMap)) {
      properties.set(k, [...vals]);
    }
    Object.assign(defaults, defMap);
  } else {
    // Fallback to client block_definition for any synthetic/custom IDs
    const def = states[id];
    const tmp = new Map<string, Set<string>>();
    const add = (k: string, v: string) => {
      let set = tmp.get(k);
      if (!set) {
        set = new Set();
        tmp.set(k, set);
      }
      set.add(v);
    };
    if (def?.variants) {
      for (const variantKey of Object.keys(def.variants)) {
        if (!variantKey) continue;
        for (const pair of variantKey.split(",")) {
          const eq = pair.indexOf("=");
          if (eq > 0) add(pair.slice(0, eq), pair.slice(eq + 1));
        }
      }
    }
    for (const [k, set] of tmp) {
      const vals = [...set].sort();
      properties.set(k, vals);
      if (vals[0] !== undefined) defaults[k] = vals[0];
    }
  }

  const res: BlockstateSchema = { properties, defaults };
  schemaCache.set(id, res);
  return res;
}

export const canWaterlog = (id: string) => blockstateSchema(id).properties.has("waterlogged");

/** Returns known blockstate property names and their possible values for a Minecraft block ID. */
export function blockstateProperties(id: string): Map<string, string[]> {
  return blockstateSchema(id).properties;
}

/** What decides how a block looks, as in a newly made one, for all that the notation leaves out. */
export function fallbackProperties(id: string): Record<string, string> {
  const { defaults } = blockstateSchema(id);
  // Its parts each have conditions of their own.
  if (states[id]?.multipart) return { ...defaults };
  const key = Object.keys(states[id]?.variants ?? {})[0];
  // Heads look the same in every state here, but have models of our own that do turn.
  if (!key) return { ...defaults };
  return Object.fromEntries(
    key.split(",").map((part) => {
      const [name, first] = part.split("=");
      return [name, defaults[name] ?? first];
    }),
  );
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}. Run "pnpm assets".`));
    img.src = src;
  });
}

export interface ResourcePack extends Resources {
  addFrame(frame: string, item: string): boolean;
}

interface OverlayData {
  blockstates: Json;
  models: Json;
  uvMap: Record<string, number[]>;
}

interface ResourceOverlay extends OverlayData {
  atlas: HTMLImageElement;
}

let baseAtlasPromise: Promise<HTMLImageElement> | undefined;
function loadBaseAtlas() {
  return (baseAtlasPromise ??= loadImage(atlasUrl));
}

function normalizeWhen(condition: Json): Json {
  const normalized: Json = {};
  for (const [key, value] of Object.entries(condition)) {
    normalized[key] =
      (key === "OR" || key === "AND") && Array.isArray(value)
        ? value.map(normalizeWhen)
        : String(value);
  }
  return normalized;
}

function normalizeBlockstate(json: Json): Json {
  if (!Array.isArray(json.multipart)) return json;
  return {
    ...json,
    multipart: json.multipart.map((part: Json) =>
      part.when ? { ...part, when: normalizeWhen(part.when) } : part,
    ),
  };
}

function normalizeRotation(rotation: Json | undefined): Json | undefined {
  if (!rotation || rotation.axis) return rotation;
  const axes = (["x", "y", "z"] as const).filter((axis) => Number(rotation[axis]) !== 0);
  if (axes.length !== 1) return undefined;
  const axis = axes[0];
  return {
    origin: rotation.origin,
    axis,
    angle: rotation[axis],
    ...(rotation.rescale !== undefined ? { rescale: rotation.rescale } : {}),
  };
}

function normalizeModel(json: Json): Json {
  let textures: Json | undefined;
  if (json.textures) {
    textures = {};
    for (const [key, value] of Object.entries(json.textures as Json))
      textures[key] = value?.sprite ?? value;
  }
  const display = json.display
    ? Object.fromEntries(
        Object.entries(json.display as Json).map(([key, value]) => [
          key,
          value ? { ...(value as Json) } : value,
        ]),
      )
    : undefined;
  const elements = Array.isArray(json.elements)
    ? json.elements.map((el: Json) => {
        if (!el.rotation || el.rotation.axis) return el;
        const rotation = normalizeRotation(el.rotation);
        if (rotation) return { ...el, rotation };
        const rest = { ...el };
        delete rest.rotation;
        return rest;
      })
    : undefined;
  return { ...json, textures, display, elements };
}

function buildResources(atlas: HTMLImageElement, overlay?: ResourceOverlay): ResourcePack {
  const mergedStates: Json = overlay ? { ...states, ...overlay.blockstates } : states;
  const mergedModels: Json = overlay
    ? { ...(models as Json), ...overlay.models }
    : (models as Json);

  const definitions: Record<string, BlockDefinition> = {};
  for (const [id, json] of Object.entries(mergedStates))
    definitions["minecraft:" + id] = BlockDefinition.fromJson(normalizeBlockstate(json));

  for (const id of CARTS)
    definitions["minecraft:" + id] = BlockDefinition.fromJson(cartDefinition(id, mergedStates));

  for (const [id, json] of [...chestDefinitions, ...skullDefinitions, ...allMobDefinitions])
    definitions["minecraft:" + id] = BlockDefinition.fromJson(json);

  Object.assign(BlockColors, sheepTints);

  definitions["minecraft:shulker_box"] = BlockDefinition.fromJson(shulkerDefinition);

  const blockModels: Record<string, BlockModel> = {};
  blockModels[shulkerModelName] = BlockModel.fromJson(shulkerModel);
  for (const [name, json] of [...chestModels, ...skullModels, ...allMobModels])
    blockModels[name] = BlockModel.fromJson(json);
  for (const id of CARTS)
    for (const [name, json] of cartModels(id)) blockModels[name] = BlockModel.fromJson(json);
  for (const [id, json] of Object.entries(mergedModels))
    blockModels["minecraft:" + id] = BlockModel.fromJson(normalizeModel(json));
  for (const model of Object.values(blockModels))
    model.flatten({ getBlockModel: (id) => blockModels[id.toString()] });

  // Side by side, which fits in a smaller square than one below the other.
  const totalWidth = atlas.width + (overlay ? overlay.atlas.width : 0);
  const totalHeight = Math.max(atlas.height, overlay ? overlay.atlas.height : 0);
  // The graphics card only makes smaller versions of textures with such a size.
  const size = 2 ** Math.ceil(Math.log2(Math.max(totalWidth, totalHeight)));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  context.drawImage(atlas, 0, 0);
  if (overlay) context.drawImage(overlay.atlas, atlas.width, 0);

  const uvs: Record<string, [number, number, number, number]> = {};
  const addTextures = (map: Record<string, number[]>, left: number) => {
    for (const [id, [u, v, du, dv]] of Object.entries(map))
      uvs[Identifier.create(id).toString()] = [
        (left + u) / size,
        v / size,
        (left + u + du) / size,
        (v + dv) / size,
      ];
  };
  addTextures(uvMap as unknown as Record<string, number[]>, 0);
  if (overlay) addTextures(overlay.uvMap, atlas.width);
  const imageData = context.getImageData(0, 0, size, size);
  const textureAtlas = new TextureAtlas(imageData, uvs);

  // Classify each block's culling and transparency flags from its flattened models and atlas alpha.
  type AlphaKind = "opaque" | "cutout" | "translucent";
  const alphaCache = new Map<string, AlphaKind>();
  function textureAlpha(id: string): AlphaKind {
    const cached = alphaCache.get(id);
    if (cached) return cached;
    const uv = uvs[id];
    if (!uv) return "opaque";
    const x0 = Math.round(uv[0] * size);
    const y0 = Math.round(uv[1] * size);
    const x1 = Math.round(uv[2] * size);
    const y1 = Math.round(uv[3] * size);
    let kind: AlphaKind = "opaque";
    for (let y = y0; y < y1; y++) {
      const row = y * size * 4;
      for (let x = x0; x < x1; x++) {
        const a = imageData.data[row + x * 4 + 3];
        if (a > 0 && a < 255) {
          alphaCache.set(id, "translucent");
          return "translucent";
        }
        if (a === 0) kind = "cutout";
      }
    }
    alphaCache.set(id, kind);
    return kind;
  }

  const pixelsOf: PixelsOf = (texture) => {
    const uv = uvs[Identifier.create(texture).toString()];
    if (!uv) return undefined;
    const [x0, y0, x1, y1] = uv.map((v) => Math.round(v * size));
    return (u, v) => {
      const x = x0 + Math.floor(((u + 0.5) / 16) * (x1 - x0));
      const y = y0 + Math.floor(((v + 0.5) / 16) * (y1 - y0));
      return imageData.data[(y * size + x) * 4 + 3] > 0;
    };
  };

  const SIX_FACES = ["up", "down", "north", "south", "east", "west"] as const;
  const ALWAYS_TRANSLUCENT = new Set([
    "water",
    "bubble_column",
    "nether_portal",
    "ice",
    "frosted_ice",
    "slime_block",
    "honey_block",
    "tinted_glass",
  ]);
  const SELF_CULL_CUTOUT = new Set(["glass", "glass_pane", "tinted_glass"]);
  const flagCache = new Map<string, BlockFlags>();

  function getBlockFlags(id: Identifier): BlockFlags {
    const key = id.toString();
    const cached = flagCache.get(key);
    if (cached) return cached;

    const path = id.path;
    if (
      ALWAYS_TRANSLUCENT.has(path) ||
      path.endsWith("_stained_glass") ||
      path.endsWith("_stained_glass_pane")
    ) {
      const flags: BlockFlags = { opaque: false, semi_transparent: true, self_culling: true };
      flagCache.set(key, flags);
      return flags;
    }

    const rawDef = definitions[key];
    if (!rawDef) {
      const flags: BlockFlags = { opaque: false };
      flagCache.set(key, flags);
      return flags;
    }
    const rawVariants = rawDef.variants
      ? Object.values(rawDef.variants).flatMap((v) => (Array.isArray(v) ? v : [v]))
      : [];
    const rawParts = rawDef.multipart
      ? rawDef.multipart.flatMap((p) => (Array.isArray(p.apply) ? p.apply : [p.apply]))
      : [];
    const modelRefs = [...rawVariants, ...rawParts];

    let hasTranslucent = false;
    let allOpaque = true;
    let allFullCubes = Boolean(rawDef.variants) && rawVariants.length > 0;

    for (const ref of modelRefs) {
      const model = blockModels[Identifier.parse(ref.model).toString()];
      const elements = model?.elements;
      if (!model || !elements?.length) {
        allFullCubes = false;
        continue;
      }
      const hasFullCube = elements.some(
        (e) =>
          !e.rotation &&
          e.from[0] <= 0 &&
          e.from[1] <= 0 &&
          e.from[2] <= 0 &&
          e.to[0] >= 16 &&
          e.to[1] >= 16 &&
          e.to[2] >= 16 &&
          SIX_FACES.every((f) => e.faces?.[f]?.texture),
      );
      if (!hasFullCube) allFullCubes = false;

      for (const e of elements) {
        for (const face of Object.values(e.faces ?? {})) {
          if (!face?.texture) continue;
          const kind = textureAlpha(model.getTexture(face.texture).toString());
          if (kind === "translucent") hasTranslucent = true;
          if (kind !== "opaque") allOpaque = false;
        }
      }
    }

    const flags: BlockFlags = hasTranslucent
      ? { opaque: false, semi_transparent: true, self_culling: true }
      : {
          opaque: allFullCubes && allOpaque,
          semi_transparent: false,
          self_culling: SELF_CULL_CUTOUT.has(path),
        };
    flagCache.set(key, flags);
    return flags;
  }

  /** Registers a frame with its item, so that blocks asking for it can be drawn. False if there is nothing to draw for the item. */
  const frameVariantsSoFar: Record<string, Record<string, Json>> = {};
  function addFrame(frame: string, item: string) {
    const look = item ? frameItem(item, mergedModels, pixelsOf) : undefined;
    const key = item || "none";
    const name = `minecraft:block/${frame}_${key}`;
    if (!blockModels[name]) {
      const template = mergedModels["block/template_item_frame"].elements;
      const built = BlockModel.fromJson(normalizeModel(frameModel(frame, template, look)));
      built.flatten({ getBlockModel: (id) => blockModels[id.toString()] });
      blockModels[name] = built;
    }
    const variants = Object.assign((frameVariantsSoFar[frame] ??= {}), frameVariants(name, key));
    definitions["minecraft:" + frame] = BlockDefinition.fromJson({ variants });
    return !item || look !== undefined;
  }

  const resources: Resources = {
    getBlockDefinition: (id) => definitions[id.toString()],
    getBlockModel: (id) => blockModels[id.toString()],
    getTextureUV: (id) => textureAtlas.getTextureUV(id),
    getTextureAtlas: () => textureAtlas.getTextureAtlas(),
    getPixelSize: () => textureAtlas.getPixelSize(),
    getBlockFlags,
  };
  return Object.assign(resources, { addFrame });
}

export async function loadResources(): Promise<ResourcePack> {
  return buildResources(await loadBaseAtlas());
}

export async function loadVanillaTweaksResources(): Promise<ResourcePack> {
  const base = import.meta.env.BASE_URL;
  const [atlas, vtAtlas, response] = await Promise.all([
    loadBaseAtlas(),
    loadImage(`${base}vanilla-tweaks-atlas.png`),
    fetch(`${base}vanilla-tweaks.json`),
  ]);
  if (!response.ok)
    throw new Error(`Could not load vanilla-tweaks.json (HTTP ${response.status}).`);
  const data = (await response.json()) as OverlayData;
  return buildResources(atlas, { ...data, atlas: vtAtlas });
}
