# Redstone Schematic Language (v2) — Guiding Principles & Design Decisions

This document captures the design philosophy, mental model, and settled grammar/semantics decisions for the v2 plain-text schematic language. It is intended as a reference for contributors and AI assistants so future additions stay consistent rather than introducing ad-hoc special cases.

For user-facing syntax summaries, see [README.md](../README.md) and the in-app help in [help-content.ts](../src/panels/help-content.ts).

---

## 1. Core Goals

1. **Human-readable first, 3D-composable second.** A schematic should still read cleanly top-down as a slice-based text file without a viewer open. Higher-level 3D composition (`imports`, `subcomponent`, `build`) extends slice notation rather than replacing it with a verbose scene graph.
2. **Mod scope vs. authoring scope.** The Minecraft export mod is only expected to export 1-axis slices from a region. Multi-axis composition, parameterization, and library reuse are authored in text or via the web app's Composer UI.
3. **One mental model, minimal special syntax.** Prefer general rules (expressions, lexical scopes, block IDs as globals) over one-off syntax escapes (such as `{param}` braces in `legend:` or quoting rules that differ arbitrarily between sections).
4. **Fail loud, fail early.** Typos, unknown identifiers, misspelled parameters, missing operator spaces, and accidental block collisions should produce clear diagnostics rather than silently falling back.
5. **Non-simulation renderer.** The format describes static block layout, states, inventories, and annotations — it does not simulate redstone tick behavior.

---

## 2. File Layout & Syntax Structure

### Indentation-based sections & top-down ordering

- Sections use space indentation (`description:`, `imports:`, `params:`, `derived:`, `legend:`, `slice`, `shape`, `subcomponent`, `build:`, `notes:`). Tabs are rejected to avoid misaligned grids.
- `description:` is free text: nothing in it is parsed, not even `#`. It is one block of prose for the whole schematic, while `notes:` belong to blocks.
- Blank lines are allowed between sections — both at the document root and inside a `subcomponent` body.
- Inside a `slice` body, blank lines separate stacked layers along the plane's orthogonal axis (`+z` for `xy`, `+y` for `xz`, `+x` for `zy`).
- **Top-down reading & declare-before-use:**
  - **Canonical top-level order:** header (`#`, `tier`, `variant`, `category`, `layout`, `author`, `tags`) → `description:` → `imports:` → `params:` → `derived:` → `legend:` → definitions (`slice`, `shape` and `subcomponent`, which may interleave) → `build:` → `notes:`.
  - **Canonical `subcomponent` order:** `params:` → `derived:` → `legend:` → local named `slice`s → composition body (`insert` / inline anonymous `slice:`). `imports:` is top-level only.
  - **Out-of-order sections produce a hard error.**
  - **Options that do not exist are errors**, everywhere, and the message lists the ones that do.
  - **A name is declared once per scope** (`imports:` aliases, `params:` and `derived:` share one). Shadowing a name from an enclosing scope is fine; the scope qualifiers reach past it.
  - **Shadowing a global block ID in the same scope:** naming a variable after a block (e.g. `glass = white_stained_glass`) is allowed and shadows the global block (accessible via `global.glass`), **unless** that bare block name was already referenced earlier in the same scope (`a = glass` followed by `glass = dirt`). Rebinding a block name mid-scope is a hard error — use `global.<block>` on the earlier line or pick a different variable name.
  - **Use-before-declare produces a hard error:** variables, `imports:` aliases, `legend:` symbols, `slice`s, and `subcomponent`s must be declared above the point where they are referenced.
  - **Intentional exceptions:**
    - `notes:` lives at the bottom like footnotes; validating note numbers is a direct AST lookup after parsing, not text lookahead.
    - A standalone top-level `slice:` without a `build:` block acts as an implicit `build:`.

### Pipe-delimited slice grids

- Every slice row is pipe-delimited (`| S | Rp:e2 | . |`), modeled after Markdown tables.
- Whitespace inside a cell is free padding for visual alignment and separates a block token from trailing note numbers (`| H:e 1 |`).
- Empty cells (`|   |`) and `.` both mean air.

### Coordinates, planes, and transforms

- **Planes & axes** use `x`, `y`, `z` (`plane: xy | xz | zy`, `stack: x | -x | y | -y | z | -z`).
- **Individual block directions** use Minecraft-intuitive `n`, `e`, `s`, `w`, `u`, `d`.
- **Implicit stack axis:** a `plane` implies its orthogonal stack axis (`xy` → `+z`, `xz` → `+y`, `zy` → `+x`). Multi-axis repeating uses map syntax (`repeat: { x: 3, -z: 5 }`) or explicit stepped vectors (`repeat: [{ count: 8, step: [1, 0, 1] }]`) alongside `repeat-step` and `repeat-gap`.
- **Rotation:** `rotate` accepts `0`, `90`, `180`, `270`, and explicit `90cw` / `90ccw` (unitless angles default to clockwise).

---

## 3. Unified Value & Scoping Model

### Minecraft block IDs are built-in globals

- Every valid Minecraft block ID (e.g. `smooth_stone`, `redstone_wire`, `slime_block`, `honey_block`) is treated as a built-in `global` binding whose value is that block ID.
- Because block IDs live in the global scope, `legend:` entries, `params:` defaults, `derived:` values, and `insert` param overrides all share the exact same expression rules — no quotes or `{...}` wrapper syntax is needed for block values:
  ```text
  params:
    sticky-block = slime_block

  legend:
    Sk = sticky-block

  build:
    insert "panel" {
      repeat: { z: slices },
      params: { sticky-block: repeat-index >> even ? slime_block : honey_block }
    }
  ```
- Any bare identifier that is neither a declared variable in scope nor a valid Minecraft block ID (or recognized block alias) is an immediate error — typos are never silently coerced into strings.

### `legend:` is a local block-alias table

- Semantically, `legend:` declares short symbols for slice grids; functionally, each entry's right-hand side is an expression that must resolve to a plain Minecraft block ID.
- **A symbol is a new name.** It cannot be that of a block, a param, a derived value, an import or, in a subcomponent, a symbol of the document. The exception is a block that stands for itself (`stone = stone`), as cells can only hold symbols.
- **Block modifiers live in slice grids only.** Direction/state shorthands (`:e`, `*`, `-`), riders (`+If:e`), and raw blockstates (`[lit=true]`) belong inside slice cells, not on `legend:` entries.
- **Raw blockstates as an escape hatch.** Shorthand covers common redstone states, while `[prop=value]` raw Minecraft blockstates ensure any block or future Minecraft update can always be represented (and properly rotated/flipped).

### Scoped `subcomponent`s (mini-documents)

- A `subcomponent` is a reusable assembly that mirrors the structure of a document: it may declare its own indented `params:`, `derived:`, `legend:`, and local named `slice`s alongside inline anonymous `slice:` blocks and `insert` statements.
- A `subcomponent` declares its own inputs and defaults in `params:` so reading the definition tells you its interface without hunting through call sites.
- **Lexical scoping (not dynamic scoping):**
  - Identifier resolution order inside a `subcomponent` is strictly lexical:
    1. `inner` — the current `subcomponent`'s own `params:` and `derived:` (plus local loop/size built-ins where applicable)
    2. `outer` — the enclosing document's root `params:` and `derived:`
    3. `global` — built-in Minecraft block IDs
  - A `subcomponent` **never** inherits local variables from whichever other `subcomponent` called `insert` on it.
  - Inner names shadow outer names and global block IDs by default.
- **Optional scope qualifiers (`inner.`, `outer.`, `global.`):**
  - Variables are **not** required to be namespaced (`params.x` / `derived.x` was deliberately rejected to keep math and derivations concise).
  - Instead, optional `inner.<name>`, `outer.<name>`, and `global.<name>` qualifiers are available whenever an author needs to bypass shadowing (e.g. `global.glass` when a local param is named `glass`, or `outer.slices` inside a subcomponent that defines its own `slices`).

---

## 4. Expression Grammar Rules

### Kebab-case identifiers & mandatory operator whitespace

- Identifiers may contain hyphens (`delay-ticks`, `sticky-block`, `repeat-index`, `size-x`), but cannot start with `-`.
- Unary `-` attaches directly to its operand (`-3`, `-width`, `-(size-x + 1)`).
- **All binary and ternary operators require surrounding whitespace** (`+`, `-`, `*`, `/`, `%`, `==`, `!=`, `<`, `<=`, `>`, `>=`, `&&`, `||`, `>>`, `?`, `:`).
  - `5 -3` and `width-1` are rejected rather than parsed ambiguously.
  - Parentheses do not require inner spaces (`5 + (a * b) % 2`).

### Lists

- `[a, b, c]` is a list, and `list[index]` picks an item, with no space before the bracket. It replaces chains of `? :` for values that differ per copy of a repeated part.
- The first item is `list[0]`, so that `repeat-index` can be used as it is. An index outside the list is an error rather than an empty value.

### Pipe chains (`>>`) over nested function calls

- Chained transformations use left-to-right `>>` pipes instead of deeply nested `a(b(c(x)))` calls:
  ```text
  items = delay-ticks / 8 >> round >> clamp(1, 320)
  ```
- By default, the piped value is passed as the first argument; `_` acts as an explicit placeholder when it belongs elsewhere (`>> stack("cobblestone", _)`).
- Per-copy expressions in `insert ... { repeat: ..., params: { ... } }` have access to `odd` / `even` pipe helpers and `cond ? a : b` ternary expressions. In `params:`, `repeat-index-x`, `repeat-index-y`, and `repeat-index-z` are always available (defaulting to `0` for axes that do not repeat). `repeat-index` is also available when repeating over at most one axis, and is disallowed when repeating over more than one axis.

---

## 5. Composition, Organization & Safety Defaults

### Hierarchy & variants

- Library schematics are organized into two tiers reflecting composability level:
  - `component` — reusable parts, from small circuits (clocks, pulse limiters, extenders) to sub-assemblies (item sorters, shulker loaders)
  - `build` — complete contraptions
- **Variants live as sibling files** inside a named folder (e.g. `components/shulker-loader/standard.txt` and `chest-output.txt`), with `variant:` in the header rather than cramming multiple designs into one file.
- **Local vs. shared:** building blocks that stand on their own live as their own schematics, imported via top-level `imports:`. A `subcomponent` belongs to its file, but other files can use it.
- **Parts of an import:** `insert "fan.inner-loop"` places one subcomponent or named slice of the schematic imported as `fan`.
  - Every named part can be used, without marking it as shared. Renaming one breaks the files that use it, with an error that lists the parts there are.
  - Scoping stays lexical: a part sees the legend, notes and parameter defaults of the file it was written in. `params:` only reaches the parameters that the subcomponent itself declares.
  - The dot was chosen over a part in the path (`"components/fan#inner-loop"`) and a list (`inner-loop from "..."`), as it leaves `imports:` as it was and suits autocomplete.

### Implicit 1×1×1 block components

- Every Minecraft block ID is automatically usable as a 1×1×1 component in `insert` (e.g. `insert "smooth_stone" { repeat: { x: 6, z: 4 } }`), removing the need for a special `ground:` directive or single-block wrapper slices.
- `insert "air"` takes up room but places nothing, so with `overlap: replace` it clears blocks from a larger shape. It does so in every `overlap-mode`, as air that is asked for by name can only be meant to clear. The empty cells of a slice or a subcomponent do not clear anything with `overlap-mode: non-air`.

### Shapes

- A `shape` is a definition like a `slice` or `subcomponent`, drawn by `draw` and `punch` lines that are read as `insert` is: first what, then options in braces.
- **A name in quotes with `params:`, not a function:** `draw "octagon" { params: { width: 41 } }` instead of `octagon(41)`. Functions are built in, take values by position and only calculate, while shapes are defined in schematics and take their params by name. The order of params has no meaning, imports work as for any part (`draw "castle.tower"`), and a param can hold the name of a shape. There is one form only, although the function is shorter.
- `polygon` is a word of the language and not a shape, as it takes points instead of params.
- **`block:` is for all of it, `fill:` and `border:` for a part of it.** Giving only one of the two leaves the other as it was, and `block:` next to them is an error, as it would have to mean the rest. A `punch` has nothing to fill, so it only takes a `border:`.
- **Blocks are written in full**, as with `insert`: the symbols of the legend are only for the cells of slices.
- **`diagonals: open | joined`** says how a border goes round a corner of blocks. The extra blocks of `joined` go inwards, so that a shape keeps its size, and around a hole they go outwards, so that the hole does. Where two straight sides meet, the corner is always there.
- **A shape with blocks needs a `plane:`.** Most shapes are floors, while slices are mostly walls, so any default would be wrong half of the time. An outline lies the way of the shape that draws it.
- **A shape is drawn with the blocks it has**, and `block:`, `fill:` and `border:` give it others, so that what you see of a shape by itself is what you get. A shape without blocks is an outline: it cannot be inserted, as there is nothing to place. The ready-made shapes are outlines.
- **A `corner` that does not fit is an error if the line has only numbers.** With a param or a formula in it, the line can be right for other values, so it is cut off as far as there is room.
- The ready-made shapes behave as if they were written in the language, and a shape of the same name replaces one.

### `build:`

- **Everything that is placed is in a `build:`**, also a single slice. A lone slice used to count as the build, which was an exception to learn, and it stopped being one as soon as another part was added.
- **A file with only named parts can go without it**, as a collection for others to import. The Viewer shows the parts next to each other, and inserting such a file as a whole is an error that lists them.
- A slice or shape without a name outside of a `build:` or `subcomponent` is an error, but is still shown while you write.

### Overlap safety defaults

- Default overlap policy is **`overlap: error`** and default mode is **`overlap-mode: bounding-box`**.
- Overwriting (`overlap: replace`), preserving (`overlap: keep`), or checking only placed blocks (`overlap-mode: non-air`) must be opted into explicitly, either on an `insert` or on its `repeat-overlap`.

### Tooling & preservation invariants

- **Formatter:** formatting aligns pipe tables and `=` columns, and must preserve original source expressions verbatim (including computed `legend:` entries, scope qualifiers, and ternary expressions).
- **Editor parity:** syntax highlighting, autocomplete, caret-to-3D highlighting, and click-to-caret navigation should stay in sync with the AST and scope rules rather than relying on fragile ad-hoc regexes that diverge from the parser.
- **Extensibility:** top-level and indented block keywords should remain clean so future features (such as conditional `when` blocks) can be added without breaking existing syntax.
