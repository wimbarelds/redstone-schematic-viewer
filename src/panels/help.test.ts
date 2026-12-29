import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { composeDocument } from "../language/compose";
import { parseDocument } from "../language/parser";
import { isItem } from "../minecraft/items";
import { blockstateProperties, isBlock } from "../minecraft/resources";
import { inlineHtml } from "./help";
import { HELP_TOPICS, helpExamples, helpMarkdown, searchHelp } from "./help-content";

const compose = (source: string) => {
  const doc = parseDocument(source, { isBlock });
  const scene = composeDocument(doc, { isBlock, isItem, statesOf: blockstateProperties });
  return { doc, scene };
};

it("draws code, also with backticks in it, and links", () => {
  expect(inlineHtml("Use `a`, ``id`b` `` or **c**, see [D](#e/f).")).toBe(
    'Use <code>a</code>, <code>id`b`</code> or <strong>c</strong>, see <button type="button" class="help-jump" data-jump-topic="e" data-jump-detail="f">D</button>.',
  );
});

describe("help structure", () => {
  it("has unique topic and detail ids and valid cross-links", () => {
    const topicMap = new Map(HELP_TOPICS.map((t) => [t.id, new Set(t.details.map((d) => d.id))]));
    expect(topicMap.size).toBe(HELP_TOPICS.length);

    for (const topic of HELP_TOPICS) {
      expect(topicMap.get(topic.id)!.size).toBe(topic.details.length);
      const texts: string[] = [topic.lead];
      const collect = (blocks: typeof topic.blocks) => {
        for (const block of blocks) {
          if (block.kind === "p") texts.push(block.text);
          else if (block.kind === "ul") texts.push(...block.items);
          else if (block.kind === "keys") texts.push(...block.rows.map((r) => r.desc));
          else if (block.kind === "cards") {
            for (const item of block.items) expect(topicMap.has(item.topicId)).toBe(true);
          }
        }
      };
      collect(topic.blocks);
      for (const detail of topic.details) collect(detail.blocks);

      for (const text of texts) {
        for (const match of text.matchAll(/\[[^\]]+\]\(#([a-z0-9-]+)(?:\/([a-z0-9-]+))?\)/g)) {
          const [, targetTopic, targetDetail] = match;
          expect(topicMap.has(targetTopic!)).toBe(true);
          if (targetDetail) expect(topicMap.get(targetTopic!)!.has(targetDetail)).toBe(true);
        }
      }
    }
  });

  it("matches every element id queried inside #help in index.html", () => {
    const html = readFileSync("index.html", "utf8");
    for (const id of [
      "help",
      "help-title",
      "help-page",
      "help-window",
      "copy-help",
      "help-search",
      "help-tabs",
      "help-main",
      "help-results",
      "help-panels",
      "help-status",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
  });
});

describe("help examples", () => {
  it.each(helpExamples().map((ex) => [`${ex.topicId}/${ex.detailId ?? "core"}`, ex]))(
    "parses and composes %s with no errors",
    (_name, ex) => {
      const { doc, scene } = compose(ex.source);
      expect(doc.errors).toEqual([]);
      expect(scene.errors).toEqual([]);
      expect(scene.cells.length).toBeGreaterThan(0);
    },
  );
});

describe("help Markdown export", () => {
  const md = helpMarkdown();

  it("includes every topic and every progressive disclosure without UI chrome", () => {
    for (const topic of HELP_TOPICS) {
      expect(md).toContain(`## ${topic.title}`);
      for (const detail of topic.details) expect(md).toContain(`### ${detail.title}`);
    }
    expect(md).not.toContain("](#");
    expect(md).not.toContain("Pick a topic to go deeper");
  });

  it("tells how blocks are given to shapes, and where legend symbols work", () => {
    expect(md).toContain("fill: smooth_stone, border: stone_bricks");
    expect(md).toContain("Drawn shapes keep their blocks");
    expect(md).toContain("needs a `build:` to place anything");
    expect(md).toContain("take a symbol of the legend or a block ID");
    expect(md).toContain("corner:` that does not fit");
  });

  it("covers every part of the format and the editor", () => {
    for (const snippet of [
      "Etho hopper clock",
      "Rp:e2=*",
      "Cm:w-*",
      "Wa:3",
      "Cr:ue",
      "Sl:u~",
      "Pd:d",
      "Ph:es",
      "Ch:se Ch:sw",
      "Pr:w^*",
      "To+Sh:e",
      "iron_golem",
      "Cb[lit=true]",
      "diagonals: joined",
      "interactive: false",
      "repeat-overlap",
      "inner.",
      "colors[index]",
      "Ctrl+D",
      "F2",
      "inventory:",
    ]) {
      expect(md).toContain(snippet);
    }
  });
});

describe("help search", () => {
  const helpWords = helpMarkdown().replace(/[`*]/g, "").split(/\s+/);

  it("returns nothing for blank queries or unmatched text", () => {
    expect(searchHelp("")).toEqual([]);
    expect(searchHelp("   ")).toEqual([]);
    expect(searchHelp("not-a-real-help-word-xyz")).toEqual([]);
  });

  it("shows whole words around what was found", () => {
    for (const { snippet } of [...searchHelp("overlap"), ...searchHelp("block")]) {
      const words = snippet.replace(/^…|…$/g, "").split(" ");
      expect(words.length).toBeGreaterThan(3);
      expect(helpWords).toEqual(expect.arrayContaining([words[0], words.at(-1)]));
    }
  });

  it("finds details tucked inside progressive disclosures", () => {
    expect(searchHelp("waterlogging")).toEqual(
      expect.arrayContaining([expect.objectContaining({ topicId: "slices", detailId: "liquids" })]),
    );
    expect(searchHelp("locked repeater")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ topicId: "slices", detailId: "redstone-states" }),
      ]),
    );
    expect(searchHelp("octagon corner")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ topicId: "shapes", detailId: "ready-made" }),
      ]),
    );
    expect(searchHelp("F2")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ topicId: "editor", detailId: "shortcuts" }),
      ]),
    );
    expect(searchHelp("piglin")).toEqual(
      expect.arrayContaining([expect.objectContaining({ topicId: "slices", detailId: "riders" })]),
    );
  });
});
