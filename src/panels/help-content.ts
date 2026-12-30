// Structured progressive-learning help: one source of truth for the dialog, in-help search, and "Copy Markdown".

export type HelpBlock =
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "code"; source: string; caption?: string }
  | { kind: "keys"; rows: Array<{ keys: string; desc: string }> }
  | {
      kind: "cards";
      intro?: string;
      items: Array<{ topicId: string; title: string; summary: string }>;
    };

export interface HelpDetail {
  id: string;
  title: string;
  /** Short cue shown beside the title before expanding. */
  hint: string;
  blocks: HelpBlock[];
}

export interface HelpTopic {
  id: string;
  title: string;
  /** Short label for the navigation list and pager buttons. */
  navTitle: string;
  lead: string;
  blocks: HelpBlock[];
  details: HelpDetail[];
}

export const HELP_TITLE = "How to read and write a text schematic";

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: "start",
    title: "Start here",
    navTitle: "Start here",
    lead: "A text schematic describes a Minecraft redstone build as indented plain text — from a single slice to a 3D multi-part contraption with live parameters.",
    blocks: [
      {
        kind: "p",
        text: "Most schematics only need three parts: a `legend:` that gives blocks short names, a `slice` drawn between `|` pipes, and a `build:` that places everything in the scene.",
      },
      {
        kind: "code",
        caption: "A minimal schematic",
        source: `# Simple repeater line
legend:
  S  = smooth_stone
  Rp = repeater
  R  = redstone_wire

build:
  slice { plane: xy }:
    | R | Rp:e2 | R |
    | S | S     | S |`,
      },
      {
        kind: "ul",
        items: [
          "`legend:` maps short symbols like `Rp` to Minecraft block IDs. Use them in slice cells, or as a block anywhere else (`insert S`, `border: G`).",
          "`slice` draws rows of blocks between `|` pipes (`Rp:e2` faces east with 2 ticks). Blank cells and `.` are air.",
          "`build:` is what gets placed in the scene. A file without a `build:` only defines parts for other schematics to import, and the Viewer shows them side by side.",
          "Indentation uses spaces, never tabs.",
        ],
      },
      {
        kind: "cards",
        intro: "Pick a topic to go deeper, or step through them in order:",
        items: [
          {
            topicId: "slices",
            title: "Slices & blocks",
            summary: "Planes, stacking layers, directions, block states and riders.",
          },
          {
            topicId: "shapes",
            title: "Shapes",
            summary: "Draw circles, octagons and polygons, or punch holes.",
          },
          {
            topicId: "composition",
            title: "Composition",
            summary: "Repeat, rotate, build subcomponents and import schematics.",
          },
          {
            topicId: "params",
            title: "Parameters & math",
            summary: "Live UI controls, derived values, pipes and lists.",
          },
          {
            topicId: "notes",
            title: "Headers & notes",
            summary: "Titles, browse filters, descriptions and block inventories.",
          },
          {
            topicId: "editor",
            title: "Editor & keys",
            summary: "3D caret sync, blockstate autocomplete and shortcuts.",
          },
        ],
      },
    ],
    details: [
      {
        id: "full-example",
        title: "Full example: Etho hopper clock",
        hint: "header, params, derived, legend, slice, build and notes together",
        blocks: [
          {
            kind: "p",
            text: "Here is how all the main sections fit together in one complete component:",
          },
          {
            kind: "code",
            source: `# Etho hopper clock
tier: component
category: clocks
layout: horizontal
author: Etho
tags: timing

params:
  delay-ticks = 64 { min: 8, max: 2560, step: 8 }

derived:
  items = delay-ticks / 8 >> round >> clamp(1, 320)

legend:
  H  = hopper
  Cm = comparator
  Sp = sticky_piston
  Rb = redstone_block
  R  = redstone_wire
  S  = smooth_stone

slice "clock" { plane: xz }:
  | S | Cm:w | H:e 1 | H:w | Cm:e | S |
  | R | Sp:e | Rb    | .   | Sp:w | R |

build:
  insert "smooth_stone" { at: [0, 0, 0], repeat: { x: 6, z: 2 } }
  insert "clock"        { at: [0, 1, 0] }

notes:
  1 = { inventory: [stack("cobblestone", items) >> pad(5)] } Delay items`,
          },
        ],
      },
    ],
  },

  {
    id: "slices",
    title: "Slices & blocks",
    navTitle: "Slices & blocks",
    lead: "Write grids of blocks in a slice, point them in any direction, and expand below when you need states, water or riders.",
    blocks: [
      {
        kind: "ul",
        items: [
          "`legend:` maps short symbols to Minecraft block IDs (`Ob = observer`). A symbol cannot reuse the name of a block (except standing for itself) or of anything else. Symbols are written without quotes, also in `insert` and `params:` (`insert Sa:u`).",
          '`slice ["name"] { plane: xy | xz | zy }:` holds pipe-delimited rows (`| S | Rp:e2 | . |`). Blank cells and `.` are air.',
          "Blank lines between rows stack more layers along the plane's third axis (`+z` for `xy`, `+x` for `zy`). Those of `xz` go down: the first is the top one, as with the rows of a side view. A minus in `stack:` turns that around: `{ plane: xy, stack: -z }` has the layer furthest to the south first.",
          '`as "roof"` above a layer labels it and the layers after it, up to the next label. You can then show and hide them in the list of parts.',
        ],
      },
      {
        kind: "code",
        caption: "Two stacked layers on the horizontal xz plane",
        source: `# Stacked layers
legend:
  S  = smooth_stone
  R  = redstone_wire
  Rt = redstone_torch

build:
  slice { plane: xz }:
    | R |   | Rt:u |

    | S | S | S |`,
      },
      {
        kind: "p",
        text: "**Directions:** add `:` and a letter after the symbol (`H:e`, `Ob:u`): `n e s w` for north, east, south and west, and `u d` for up and down.",
      },
      {
        kind: "ul",
        items: [
          "In a side view (`xy`), east is right and south is toward you. In a top view (`xz`), north is up on the page.",
          "For hoppers, droppers, dispensers, pistons, repeaters, comparators, observers and crafters, the direction is where the block outputs to. Observers output through their back.",
          "A torch, lever or button sticks out from its support in that direction.",
        ],
      },
    ],
    details: [
      {
        id: "redstone-states",
        title: "Redstone states",
        hint: "repeaters, comparators, dust, torches, hoppers, pistons, bulbs and lamps",
        blocks: [
          {
            kind: "p",
            text: "Settings go straight after the direction (or straight after `:` for blocks without a direction).",
          },
          {
            kind: "ul",
            items: [
              "**Repeater:** `Rp:e2` is east with 2 ticks. Add `=` when locked and `*` when powered (`Rp:e2=`, `Rp:e*`, `Rp:e2=*`).",
              "**Comparator:** `Cm:w-` subtracts; `Cm:w` or `Cm:w=` compares. Add `*` when powered (`Cm:w*`, `Cm:w-*`).",
              "**Redstone dust:** unpowered unless given a level: `R:*7` is power 7 and `R:*` is 15.",
              "**Redstone torch:** lit by default (`Rt:u`, `Rt:e`, or with `*`); add `-` when unlit (`Rt:u-`, `Rt:e-`).",
              "**Hopper:** add `-` when redstone disables it (`H:d-`, `H:e-`).",
              "**Powered / triggered (`*`):** means on, powered, extended, or triggered for a lever, button, powered rail, piston (`Sp:e*`), dropper, dispenser, or crafter (`Dr:e*`, `Ds:e*`, `Cr:e*`). A piston facing a `piston_head` is also drawn extended automatically.",
              "**Piston head:** `Ph:e` faces east; add `s` for sticky (`Ph:es`). Facing and sticky type are inferred from an adjacent piston when omitted.",
              "**Copper bulb, redstone lamp & note block:** lit or powered with `*` (`Cb:*`, `L:*`, `N:*`).",
            ],
          },
        ],
      },
      {
        id: "building-blocks",
        title: "Slabs, stairs, trapdoors, chests & crafters",
        hint: "halves, upside-down stairs, double chests and crafter tops",
        blocks: [
          {
            kind: "ul",
            items: [
              "**Slabs:** sit in the bottom half by default, top half with `u` (`Sl:u`), or double with `ud` (`Sl:ud`).",
              "**Stairs:** take the side they face, plus `u` when upside down (`St:e`, `St:eu`). Corners join automatically.",
              "**Trapdoors:** optional facing (`n e s w`), optional `u` for the top half, and `*` when open (`Td:n*`, `Td:eu`, `Td:wu*`).",
              "**Double chest:** the second letter points toward the other half, so `Ch:se Ch:sw` is one chest facing south. A side view can only join halves lying east and west.",
              "**Crafter top:** a crafter facing up or down takes a second letter for the side its top faces: `Cr:ue` is `up_east` and `Cr:ds` is `down_south`. `Cr:u` defaults to `up_north`, and `Cr:e` is `east_up`.",
            ],
          },
        ],
      },
      {
        id: "liquids",
        title: "Water, lava, dripstone & bubble columns",
        hint: "flow levels, ~ waterlogging and bubble direction",
        blocks: [
          {
            kind: "ul",
            items: [
              "**Water & lava level:** `Wa` is a source; `Wa:3` has flowed 3 blocks from its source, `7` is the furthest, and `8` is falling.",
              "**Waterlogging (`~`):** put `~` at the end of a cell to place that block in water (`Sl:~`, `Sl:u~`, `Pr:n*~`).",
              "**Dripstone & bubbles:** pointed dripstone hangs down with `d` (`Pd:d`). A bubble column lifts with `u` (`Bc:u`) and pulls down with `d` (`Bc:d`).",
            ],
          },
        ],
      },
      {
        id: "riders",
        title: "Rails, minecarts, item frames & mobs (+ riders)",
        hint: "curved/sloped rails and sharing a cell with +",
        blocks: [
          {
            kind: "ul",
            items: [
              "**Rails:** with `Rl = rail`, `Rl:e` runs east-west and `Rl:ne` is a curve. `Pr:w^*` is a powered, sloped rail rising toward the west.",
              "**Riders (`+`):** a cell can hold a second entity after `+`: a minecart on a rail (`Rl:e+M`, `Pr:e+Mc:e`), or an `item_frame`, `glow_item_frame`, or mob sharing a cell with any block.",
              "**Item frames:** `If:e` is an empty frame facing east; `If:e=diamond` holds a diamond and `If:e=potion[potion_contents=healing]` a certain potion; `Cm:w+If:e` shares a cell with a west-facing comparator.",
              "**Mobs:** sheep in every wool colour (`white_sheep` to `black_sheep`), `cold_frog`, `temperate_frog`, `warm_frog`, `piglin`, `zombie`, `armadillo` (and `scared_armadillo`, rolled up), `copper_golem`, and `iron_golem`. `Sh:e` faces east, and `To+Sh:e` stands around a torch.",
              '**Boats:** `oak_boat` and those of other wood are written like mobs. What is in one goes in a note: `Bo:n 1`, with `1 = { passengers: ["zombie"] }`.',
            ],
          },
          {
            kind: "code",
            source: `legend:
  Cm = comparator
  Pr = powered_rail
  If = item_frame
  Mc = hopper_minecart
  To = torch
  Sh = lime_sheep

build:
  slice { plane: xy }:
    | Cm:w+If:e | Pr:e+Mc:e | If:s=diamond | To+Sh:e |`,
          },
        ],
      },
      {
        id: "raw-and-expr",
        title: "Raw blockstates, {expr} cells & computed legend entries",
        hint: "[prop=value], Rp:e{rem} and dynamic block IDs",
        blocks: [
          {
            kind: "ul",
            items: [
              "**Raw blockstates:** override any Minecraft blockstate property in square brackets (`Cb[lit=true]`, `Cp[level=7]`).",
              "**Cell interpolation:** embed expressions in `{...}` inside a cell (`Rp:e{delay}`), also among its states (`H[facing={output-facing}]`).",
              "**Computed legend entries:** because every Minecraft block ID is a built-in global value, a `legend:` entry can use variables or expressions directly (`Sk = sticky-block`). See [Parameters & math](#params).",
            ],
          },
          {
            kind: "code",
            source: `params:
  delay = 3 { min: 1, max: 4 }

legend:
  Rp = repeater
  Cb = copper_bulb

build:
  slice { plane: xz }:
    | Rp:e{delay} | Cb[lit=true] |`,
          },
        ],
      },
    ],
  },

  {
    id: "shapes",
    title: "Shapes",
    navTitle: "Shapes",
    lead: "Draw circles, octagons, rectangles, diamonds and polygons instead of writing large areas out block by block.",
    blocks: [
      {
        kind: "p",
        text: "A `shape` runs `draw` and `punch` steps in order. Give it a `plane:` (`xz` to lie flat, `xy` or `zy` to stand up) whenever it places blocks.",
      },
      {
        kind: "code",
        caption: "An outline shape drawn inside a floored arena",
        source: `shape "ring":
  params:
    size = 21
    hole = 9
  draw "circle" { params: { size: size } }
  punch "circle" { params: { size: hole } }

shape "arena" { plane: xz }:
  draw "octagon" { params: { size: 41 }, fill: smooth_stone, border: stone_bricks }
  draw "ring" { params: { size: 25, hole: 19 }, block: quartz_block }
  punch polygon [[3, 18], [7, 20], [3, 22]] { border: oak_planks }

build:
  insert "arena"`,
      },
      {
        kind: "ul",
        items: [
          "`draw` adds a shape; `punch` cuts one out of everything above it.",
          'Give `draw` blocks with `block:` (for all of it), or with `fill:` and `border:`, of which either can be left out (`draw "circle" { params: { size: 9 }, fill: smooth_stone, border: stone_bricks }`). Using `block:` together with `fill:` or `border:` is an error.',
          "`punch` takes a `border:` too, which goes around the hole.",
          "`block:`, `fill:` and `border:` take a symbol of the legend or a block ID, with the same notation as in a slice: `border: G`, `fill: Sa:u`, `block: copper_bulb[lit=true]`.",
          'An `insert` can draw a shape straight away, without a `shape` definition: `insert "rectangle" { plane: xz, params: { size: [5, 3] }, border: glass }`.',
        ],
      },
    ],
    details: [
      {
        id: "ready-made",
        title: "Ready-made shapes & polygons",
        hint: "rectangle, diamond, octagon, circle and custom points",
        blocks: [
          {
            kind: "ul",
            items: [
              '**Ready-made:** `"rectangle"`, `"diamond"`, `"octagon"` and `"circle"` accept `size` in `params:`, which is one number for the same both ways (default `9`), or two such as `[9, 5]`. Those follow the letters of the plane: `xz` is first along x, then along z.',
              '**Octagon corners:** `"octagon"` also takes `corner`, for how much is cut off each corner. Giving a `corner:` that does not fit in the octagon is an error when the line has only plain numbers.',
              "**Polygons:** `polygon [[0, 0], [6, 0], [3, 5]]` connects your own points, which are the blocks in its corners.",
            ],
          },
        ],
      },
      {
        id: "reusing-shapes",
        title: "Reusing shapes, outlines & overriding blocks",
        hint: "shapes keep their own blocks; outlines need no plane:",
        blocks: [
          {
            kind: "ul",
            items: [
              "**Drawn shapes keep their blocks:** when one shape draws another that already has blocks, those blocks stay intact. Pass `block:`, `fill:`, or `border:` to override all or part of them — for example, `border: gold_block` changes only the border and keeps the fill.",
              '**Outlines:** a shape without blocks — such as the ready-made `"circle"` or a reusable `"ring"` — is only an outline until a `draw` or an `insert` gives it blocks. An outline needs no `plane:` of its own: an `insert` gives it one.',
              '**Imported shapes:** draw a shape from an imported schematic with a dot, such as `draw "castle.tower"`.',
              "**Parts-only files:** in a file without a `build:`, all defined shapes and parts are shown next to each other in the Viewer, with blockless outlines drawn in white.",
            ],
          },
          {
            kind: "code",
            caption: "Overriding only the border of a shape that already has blocks",
            source: `shape "pad" { plane: xz }:
  draw "circle" { params: { size: 9 }, fill: smooth_stone, border: stone_bricks }

shape "gold-pad" { plane: xz }:
  draw "pad" { border: gold_block }

build:
  insert "gold-pad"`,
          },
        ],
      },
      {
        id: "shape-layout",
        title: "Positioning, diagonal borders & repeating",
        hint: "centering, at: [x, z], diagonals: joined and repeat",
        blocks: [
          {
            kind: "ul",
            items: [
              "**Position:** each `draw` or `punch` is centered on the first shape, except `polygon`, which stays where its points are. Set `at: [x, z]` to move a shape's lowest corner (or shift a polygon's points).",
              "**Diagonal borders:** `diagonals: joined` makes border blocks touch side by side, as fences and walls need. Otherwise (`open`, the default) diagonal border blocks can touch at only a corner.",
              "**Local parameters:** a named `shape` can declare its own `params:` and `derived:` above its `draw` and `punch` lines.",
              "**Repeating a line:** `repeat: 7` runs a `draw` or `punch` seven times. Use `repeat-index` (from `0`) in its other options, or every copy is the same. Without an `at:` they share one center, which gives rings.",
            ],
          },
          {
            kind: "code",
            caption: "Water that flows in from all sides, one level per ring",
            source: `shape "pool" { plane: xz }:
  draw "diamond" { params: { size: 17 }, border: stone_bricks }
  draw "diamond" {
    repeat: 7,
    params: { size: 15 - 2 * repeat-index },
    border: "water:" + (repeat-index + 1)
  }

build:
  insert "pool"`,
          },
        ],
      },
    ],
  },

  {
    id: "composition",
    title: "Composition",
    navTitle: "Composition",
    lead: "Assemble slices, shapes, single blocks and imported schematics inside build: and reusable subcomponents.",
    blocks: [
      {
        kind: "ul",
        items: [
          "`build:` is the root scene — a schematic needs a `build:` to place anything. That is also where a single slice goes. A file without a `build:` only defines parts for other files to import, shown next to each other in the Viewer.",
          '`insert` places a local named slice, shape or subcomponent, an imported schematic or part, or one block: a symbol of the legend or a Minecraft block ID (`insert S { repeat: { x: 6, z: 4 } }`, `insert Rp:e2`, `insert "smooth_stone"`).',
          '`as "..."` is a label for the list of parts and for Build. `slice "strip"` only defines a slice, for an `insert` to place, while `slice as "strip"` places it right there, with the same options as an `insert`.',
          '`insert "air"` with `overlap: replace` clears blocks, whatever the `overlap-mode`.',
        ],
      },
      {
        kind: "code",
        caption: "A floor, a slice that is inserted, and one that is placed directly",
        source: `legend:
  S = smooth_stone
  R = redstone_wire

slice "strip" { plane: xz }:
  | S | R |

build:
  insert S as "floor" { repeat: { x: 2, z: 4 } }
  insert "strip" { at: [0, 1, 0], repeat: { z: 4 } }
  slice as "wall" { plane: xy, at: [0, 0, 4] }:
    | S | S |
    | S | S |`,
      },
    ],
    details: [
      {
        id: "insert-options",
        title: "Placement, transforms & repeating",
        hint: "at, rotate, flip, repeat, repeat-step, repeat-gap",
        blocks: [
          {
            kind: "ul",
            items: [
              "`at: [x, y, z]` places the part's lowest corner at those coordinates.",
              "`rotate: 90cw | 90ccw | 180 | 270` rotates around Y; `flip: x | z` mirrors along an axis.",
              "`repeat:` copies along one or more axes: `repeat: { x: 3, -z: 5 }`, or stepped vectors `repeat: [{ count: 8, step: [1, 0, 1] }]`. A plain `repeat: 4` goes through the plane of a slice, or along the `stack:` axis of the subcomponent it is in.",
              "`repeat-step` sets the step between copies and `repeat-gap` adds air space between them.",
              "`params: { ... }` passes parameter overrides into the inserted part, evaluated per repeated copy (see [Parameters & math](#params/per-copy)).",
            ],
          },
        ],
      },
      {
        id: "conditions",
        title: "Placing something only sometimes",
        hint: "if (...):, else-if (...):, else:",
        blocks: [
          {
            kind: "ul",
            items: [
              "What is indented below `if (condition):` is only placed when the condition is true. It can hold every `insert`, `slice` and `shape` that a `build:` or `subcomponent` can, and another `if`.",
              "`else-if (condition):` and `else:` come right after it. Only the first branch that fits is placed.",
              "The condition is `true` or `false`, such as a checkbox of `params:`, or a comparison (`width > 16 && !flat`). It is read once, so `repeat-index` is not known in it.",
              'To only pick another block, part or number, `a ? b : c` is shorter: `insert flat ? "slab" : "stone"`.',
            ],
          },
          {
            kind: "code",
            caption: "A lamp or a torch on a post, or neither",
            source: `params:
  light = "lamp" { options: ["lamp", "torch", "none"] }

build:
  insert "oak_fence" { repeat: { y: 3 } }
  if (light == "lamp"):
    insert "sea_lantern" { at: [0, 3, 0] }
  else-if (light == "torch"):
    insert "torch" { at: [0, 3, 0] }`,
          },
        ],
      },
      {
        id: "overlaps",
        title: "Overlaps & locked parts",
        hint: "overlap, overlap-mode, repeat-overlap, locked: true",
        blocks: [
          {
            kind: "ul",
            items: [
              "`overlap: error | replace | keep` (default `error`) controls what happens when blocks collide.",
              "`overlap-mode: bounding-box | non-air` (default `bounding-box`) chooses whether air inside a part's box counts as a collision.",
              "`repeat-overlap` sets the overlap policy between repeated copies of the same `insert`.",
              "`locked: true` on a `slice` or an `insert` lets the pointer pass through to what is behind it — handy for glass walls. The lock in the list of parts does the same for as long as the schematic is open, without changing the text.",
            ],
          },
        ],
      },
      {
        id: "subcomponents",
        title: "Subcomponents & scoping",
        hint: "reusable assemblies, stack:, inner., outer., global.",
        blocks: [
          {
            kind: "ul",
            items: [
              '`subcomponent "name" { stack: z }:` defines a reusable assembly with its own optional `params:`, `derived:`, `legend:`, and local named `slice`s, followed by `insert` lines, and slices and shapes that it places directly (`slice as "wall" { ... }:`).',
              "`stack:` puts the parts that have no `at:` one after another, in the order of the text: `x` to the east, `z` to the south, and `y` from the top down, like the layers of a slice. A minus (`-x`) goes the other way.",
              "**Lexical scoping:** a subcomponent sees its own names and the document's, never the local names of whatever inserts it. Its own names shadow the document's; use `inner.`, `outer.`, or `global.` when you need to pick a scope explicitly.",
            ],
          },
          {
            kind: "code",
            source: `params:
  slices = 4 { min: 1, max: 16 }

subcomponent "panel":
  params:
    sticky-block = slime_block
  legend:
    Sk = sticky-block
  slice { plane: xy }:
    | Sk | Sk |

build:
  insert "panel" {
    repeat: { z: slices },
    params: { sticky-block: repeat-index >> even ? slime_block : honey_block }
  }`,
          },
        ],
      },
      {
        id: "imports",
        title: "Imports & picking parts",
        hint: "imports: aliases and dot notation like fan.inner-loop",
        blocks: [
          {
            kind: "ul",
            items: [
              '`imports:` (top-level only) binds library schematics by path: `clock = "components/etho-hopper-clock/horizontal"`.',
              'Insert the whole imported schematic (`insert clock` or `insert "clock"`), or use a dot in quotes to pick one subcomponent, named slice, or shape from it: `insert "fan.inner-loop"` (or `draw "castle.tower"` in a shape).',
              "An imported part keeps the legend and parameter defaults of its own file. Of its notes, only the inventories and passengers come along, not the text.",
            ],
          },
        ],
      },
      {
        id: "section-order",
        title: "Top-down section order",
        hint: "required order of sections and declare-before-use",
        blocks: [
          {
            kind: "p",
            text: "Top-level sections must appear in top-down order: header → `description:` → `imports:` → `params:` → `derived:` → `legend:` → `slice` / `shape` / `subcomponent` definitions → `build:` → `notes:`.",
          },
          {
            kind: "p",
            text: "Every name must be declared above where it is used, except `notes:` at the bottom.",
          },
        ],
      },
    ],
  },

  {
    id: "params",
    title: "Parameters & math",
    navTitle: "Params & math",
    lead: "Turn numbers, choices and block IDs into live Viewer controls and compute derived values with pipes and lists.",
    blocks: [
      {
        kind: "ul",
        items: [
          '`params:` declares live UI controls — numbers with bounds (`width = 10 { min: 1, max: 32, step: 1 }`), choice dropdowns (`mode = "fast" { options: ["normal", "fast"] }`), checkboxes (`true`/`false`), or text and block IDs.',
          "`derived:` computes values with math and `>>` pipe chains (`items = delay-ticks / 8 >> round >> clamp(1, 320)`).",
          "**Several names at once:** `[wide, deep] = size` gives each item of a list its own name, in `derived:` and in `params:`.",
          "All Minecraft block IDs (`slime_block`, `honey_block`, …) are built-in global values, so `params:`, `derived:`, and `legend:` can use them unquoted (`Sk = sticky-block`).",
        ],
      },
      {
        kind: "code",
        caption: "Picking wool colours per copy from a list",
        source: `params:
  length = 4 { min: 1, max: 8 }

derived:
  colors = ["white", "orange", "magenta", "light_blue"]

subcomponent "stripe":
  params:
    wool = white_wool
  legend:
    W = wool
  slice { plane: xy }:
    | W |

build:
  insert "stripe" {
    repeat: { x: length },
    params: { wool: colors[repeat-index % 4] + "_wool" }
  }`,
      },
    ],
    details: [
      {
        id: "pipes-and-spacing",
        title: "Pipes (>>), placeholder (_) & spacing rules",
        hint: "operator whitespace and built-in functions",
        blocks: [
          {
            kind: "ul",
            items: [
              "**Spaces around operators:** every binary operator (`+`, `-`, `*`, `/`, `%`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `&&`, `||`, `>>`) and ternary `?` / `:` must have spaces on both sides, because hyphens are allowed inside names like `delay-ticks`.",
              "**Pipes (`>>`):** pass the left value as the first argument of the function on the right (`delay-ticks / 8 >> round >> clamp(1, 320)`).",
              '**Placeholder (`_`):** put `_` where the piped value belongs when it isn\'t the first argument (`>> stack("cobblestone", _)`).',
              "**Built-in functions:** `round`, `floor`, `ceil`, `abs`, `sqrt`, `min`, `max`, `clamp`, `odd`, `even`, `mod`, `pow`, `if`, `stack`, `add`, `pad`.",
            ],
          },
        ],
      },
      {
        id: "per-copy",
        title: "Per-copy params, repeat-index & conditions (? :)",
        hint: "alternating blocks across repeated copies",
        blocks: [
          {
            kind: "ul",
            items: [
              "`params:` on an `insert` are evaluated separately for each repeated copy.",
              "`repeat-index-x`, `repeat-index-y`, and `repeat-index-z` are always available (`0` on axes that do not repeat), plus `repeat-index` on single-axis repeats.",
              "Combine `odd` / `even` with ternary `a ? b : c` (with spaces around `?` and `:`): `params: { sticky-block: repeat-index >> even ? slime_block : honey_block }`.",
            ],
          },
        ],
      },
      {
        id: "lists-and-text",
        title: "Lists & joining text",
        hint: "colors[index] counting from 0 and + concatenation",
        blocks: [
          {
            kind: "ul",
            items: [
              '**Lists:** declare `[a, b, c]` and index from `0` with no space before `[`: with `colors = ["white", "orange", "red"]`, `colors[index]` picks one.',
              '**Joining text:** `+` joins text and numbers, as in `colors[index] + "_wool"` or `"water:" + level`.',
            ],
          },
        ],
      },
    ],
  },

  {
    id: "notes",
    title: "Headers & notes",
    navTitle: "Headers & notes",
    lead: "Describe a schematic for the Browse library and attach text notes or container inventories to individual blocks.",
    blocks: [
      {
        kind: "ul",
        items: [
          "The first `#` line is the title. Below it, optional header lines describe the schematic (`tier:`, `variant:`, `category:`, `layout:`, `author:`, `tags:`) and `description:` holds free prose.",
          "A bare number after a block in a slice cell attaches a note (`H:e 1`). Below the build, `notes:` defines each note as `1 = text`.",
        ],
      },
    ],
    details: [
      {
        id: "headers",
        title: "Header fields & description:",
        hint: "tier, variant, browse filters, tags and prose formatting",
        blocks: [
          {
            kind: "ul",
            items: [
              "`tier: component | build` says whether it is a reusable part or a complete contraption. `variant:` tells apart versions of the same design.",
              "`category:` takes one word of your choice (such as `clocks`), `layout: vertical | horizontal | 3d` is its shape, and `author:` says who designed it (or several names separated by commas). Each is a filter when browsing.",
              "`tags: timing, water-flush` takes any other words to find it by, without spaces.",
              "`description:` takes indented lines of free text, shown below the name. A blank line starts a new paragraph, `- ` a bullet, and `1. ` a numbered step.",
            ],
          },
        ],
      },
      {
        id: "inventories",
        title: "Block inventories, boats & parameterized notes",
        hint: "{ inventory: [...] }, empty/disabled slots and stack/add/pad",
        blocks: [
          {
            kind: "p",
            text: "A note can start with an `{ inventory: [...] }` block before its text:",
          },
          {
            kind: "code",
            source: `legend:
  Cr = crafter

build:
  slice { plane: xz }:
    | Cr:e 1 |

notes:
  1 = { inventory: ['cobblestone:41', '', null] } Crafting slots`,
          },
          {
            kind: "ul",
            items: [
              "Each entry is one slot: an item ID, optionally with `:quantity`.",
              "An entry can also have the title of the item in the game: `'Splash Potion of Infestation'` or `'Hay Bale:41'`.",
              "For suggestions while you type, write ``id`hay_block` `` or ``item`Hay Bale` `` instead of quotes. A mistake in those is shown right away, also in `params:` and `derived:`.",
              "What is in a potion or on a tipped arrow goes in brackets, as in the game: `'splash_potion[potion_contents=infested]'`.",
              "`''` is an empty slot and an unquoted `null` is a disabled crafter slot.",
              "Nine slots draw as a 3×3 grid; any other count draws as rows of up to nine.",
              'Use `stack("cobblestone", items) >> pad(5)` to split a computed item count across slots and pad the rest with empty slots.',
              'Use `[] >> add("stick", 4)` to put an item in that many slots. It adds to what the list has already, so `[""] >> add(null, 8)` is one open slot and eight disabled ones.',
              'On a boat, `{ passengers: ["zombie", "white_sheep"] }` puts one or two mobs in it, the first in front.',
              'A note on a block inside a `subcomponent` can use that subcomponent\'s parameters, so `inventory: [item + ":41"]` shows the item of each copy.',
            ],
          },
        ],
      },
    ],
  },

  {
    id: "editor",
    title: "Editor & keys",
    navTitle: "Editor & keys",
    lead: "The source editor stays linked with the 3D scene and offers blockstate completion, go-to-definition, multi-cursor editing and rename.",
    blocks: [
      {
        kind: "ul",
        items: [
          "**3D caret highlight:** moving the caret onto a cell, row, slice, `draw`, `insert`, `subcomponent`, `imports:`, `legend:`, or `notes:` entry highlights its blocks in 3D.",
          "**Blockstate popover:** typing a legend symbol inside a slice cell opens a grouped blockstate popover (or press `Ctrl+Space` on any cell). Click values or use `↓`, `←`/`→`, and `Enter` to apply; `Esc` closes.",
          "**Riders & items in autocomplete:** when a cell already has a `+rider` (such as `Cm:w+If:e`), press `Tab` inside the popover to switch between the base block and the `+rider`. Type `=` after an item frame direction to autocomplete Minecraft item IDs.",
        ],
      },
    ],
    details: [
      {
        id: "shortcuts",
        title: "Keyboard shortcuts",
        hint: "go to definition, multi-cursor, rename, move lines and save",
        blocks: [
          {
            kind: "keys",
            rows: [
              {
                keys: "Ctrl+Click",
                desc: "Go to where a name is defined, even in an imported schematic. Hold `Ctrl` and hover to inspect what a name means.",
              },
              {
                keys: "Alt+← / Alt+→",
                desc: "Jump back and forward after following links.",
              },
              {
                keys: "Ctrl+D",
                desc: "Select the word at the caret, and press again to add the next match so you can edit all of them at once. `Esc` keeps only the last cursor.",
              },
              {
                keys: "F2",
                desc: "Rename the symbol or variable under the caret everywhere it is used, without touching unrelated names.",
              },
              {
                keys: "Ctrl+/",
                desc: "Toggle comments on the selected lines.",
              },
              {
                keys: "Alt+↑ / Alt+↓",
                desc: "Move lines up or down. Add `Shift` to duplicate them.",
              },
              {
                keys: "Tab / Shift+Tab",
                desc: "Indent or outdent the selected lines.",
              },
              {
                keys: "Esc",
                desc: "Leave the text field so `Tab` moves focus to the rest of the page.",
              },
              {
                keys: "Ctrl+S",
                desc: "Save to your library.",
              },
            ],
          },
        ],
      },
    ],
  },
];

/** Turns inline cross-links like `[Shapes](#shapes)` into plain text for Markdown or search. */
export function stripCrossLinks(text: string): string {
  return text.replace(/\[([^\]]+)\]\(#[^)]+\)/g, "$1");
}

function blockToMarkdown(block: HelpBlock): string | null {
  switch (block.kind) {
    case "p":
      return stripCrossLinks(block.text);
    case "ul":
      return block.items.map((item) => `- ${stripCrossLinks(item)}`).join("\n");
    case "code":
      return `\`\`\`\n${block.source.trim()}\n\`\`\``;
    case "keys":
      return block.rows
        .map(({ keys, desc }) => `- \`${keys}\`: ${stripCrossLinks(desc)}`)
        .join("\n");
    case "cards":
      // Navigation cards only duplicate the headings that follow in the Markdown document.
      return null;
  }
}

/** Generates the full, complete Markdown document from all topics and all progressive disclosures. */
export function helpMarkdown(topics: readonly HelpTopic[] = HELP_TOPICS): string {
  const parts: string[] = [`# ${HELP_TITLE}`];
  for (const topic of topics) {
    parts.push(`## ${topic.title}`);
    parts.push(topic.lead);
    for (const block of topic.blocks) {
      const md = blockToMarkdown(block);
      if (md) parts.push(md);
    }
    for (const detail of topic.details) {
      parts.push(`### ${detail.title}`);
      for (const block of detail.blocks) {
        const md = blockToMarkdown(block);
        if (md) parts.push(md);
      }
    }
  }
  return parts.join("\n\n") + "\n";
}

/** Collects every code example in the help, along with where it lives. */
export function helpExamples(topics: readonly HelpTopic[] = HELP_TOPICS): Array<{
  topicId: string;
  detailId?: string;
  caption?: string;
  source: string;
}> {
  const out: Array<{
    topicId: string;
    detailId?: string;
    caption?: string;
    source: string;
  }> = [];
  const collect = (blocks: HelpBlock[], topicId: string, detailId?: string) => {
    for (const block of blocks) {
      if (block.kind === "code") {
        out.push({
          topicId,
          detailId,
          caption: block.caption,
          source: block.source,
        });
      }
    }
  };
  for (const topic of topics) {
    collect(topic.blocks, topic.id);
    for (const detail of topic.details) collect(detail.blocks, topic.id, detail.id);
  }
  return out;
}

export interface HelpMatch {
  topicId: string;
  topicTitle: string;
  detailId?: string;
  title: string;
  snippet: string;
}

function plainText(blocks: HelpBlock[]): string {
  const chunks: string[] = [];
  for (const block of blocks) {
    switch (block.kind) {
      case "p":
        chunks.push(stripCrossLinks(block.text));
        break;
      case "ul":
        chunks.push(...block.items.map(stripCrossLinks));
        break;
      case "code":
        chunks.push(block.source);
        break;
      case "keys":
        chunks.push(...block.rows.map((r) => `${r.keys} ${stripCrossLinks(r.desc)}`));
        break;
      case "cards":
        break;
    }
  }
  return chunks.join(" ").replace(/[`*]/g, "").replace(/\s+/g, " ").trim();
}

function makeSnippet(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  let best = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (best === -1 || idx < best)) best = idx;
  }
  // Whole words only, at both ends.
  const start = best > 40 ? text.indexOf(" ", best - 40) + 1 : 0;
  const end = text.length > start + 130 ? text.lastIndexOf(" ", start + 130) : text.length;
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

/** Searches across all topics and collapsed disclosures so users can jump straight to any detail. */
export function searchHelp(query: string, topics: readonly HelpTopic[] = HELP_TOPICS): HelpMatch[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const matches: HelpMatch[] = [];
  const matchesAll = (haystack: string) => {
    const lower = haystack.toLowerCase();
    return terms.every((term) => lower.includes(term));
  };

  for (const topic of topics) {
    const body = `${topic.lead} ${plainText(topic.blocks)}`.trim();
    if (matchesAll(`${topic.title} ${body}`)) {
      matches.push({
        topicId: topic.id,
        topicTitle: topic.navTitle,
        title: topic.title,
        snippet: makeSnippet(body, terms),
      });
    }
    for (const detail of topic.details) {
      const detailBody = plainText(detail.blocks);
      if (matchesAll(`${topic.title} ${detail.title} ${detail.hint} ${detailBody}`)) {
        matches.push({
          topicId: topic.id,
          topicTitle: topic.navTitle,
          detailId: detail.id,
          title: detail.title,
          snippet: makeSnippet(detailBody || detail.hint, terms),
        });
      }
    }
  }
  return matches;
}
