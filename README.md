# Redstone schematic viewer

> **Note:** this repository was "vibe-coded": the code, schematic format and documentation were written by an AI
> assistant under human direction. Review it before relying on it.

**Live site:** https://wimbarelds.github.io/redstone-schematic-viewer/

Renders plain-text 3D composable redstone schematics with the game's block models, using [deepslate](https://github.com/misode/deepslate).

    vp install
    vp run assets   # downloads game assets, needed once after cloning
    vp dev
    vp test         # runs expression, parser, composer, and library validation tests
    vp check        # format, lint and type-check (--fix to apply)
    vp run build    # check, then build

The project uses [Vite+](https://viteplus.dev).

Schematics live in `schematics/<tier>/` (`components/`, `modules/`, `builds/`). Single-variant schematics are `.txt` files directly inside a tier folder; multi-variant families live in a subfolder (e.g. `schematics/components/double-piston-extender/horizontal.txt` and `vertical.txt`).

## Format (v2)

- **Header:** First `#` line is the title; optional `tier: component|module|build`, `variant:`, `tags:`, and `complexity: easy|medium|hard`.
- **Indentation:** Sections use space-indented blocks (`params:`, `derived:`, `use:`, `legend:`, `slice:`, `subcomponent:`, `build:`, `notes:`).
- **Parameters & derived values:**
  - `params:` declares live UI controls (`delay-ticks = 64 { min: 8, max: 2560, step: 8 }`).
  - `derived:` evaluates expressions and `>>` pipe chains (`items = delay-ticks / 8 >> round >> clamp(1, 320)`). All binary operators require surrounding spaces; `_` acts as a pipe placeholder (`>> stack("cobblestone", _)`).
- **Slices:** `slice ["name"] { plane: xy | xz | zy }:` holds indented pipe-delimited table rows (`| S | Rp:e2 | . |`; blank cells or `.` are air). Blank lines between indented rows stack additional layers along the plane's orthogonal axis (`+z` for `xy`, `+y` for `xz`, `+x` for `zy`). Cells support `{expr}` interpolation (`Rp:e{rem}`) and raw Minecraft blockstate overrides (`Cb[lit=true]`, `Cp[level=7]`).
- **Composition (`use:`, `subcomponent`, `build`):**
  - `use:` binds library schematics (`clock = "components/etho-hopper-clock"`).
  - `subcomponent "name" { stack: z }:` defines a private reusable assembly; `build:` is the root scene.
  - `insert <target> { ... }` places a local slice/subcomponent, imported schematic, or any Minecraft block ID as an implicit 1×1×1 component (`insert "smooth_stone" { repeat: { x: 6, z: 4 } }`).
  - Options: `at: [x, y, z]`, `rotate: 90cw | 90ccw | 180 | 270`, `flip: x | z`, `repeat: N | { x: 3, -z: 5 } | [{ count: 8, step: [1, 0, 1] }]`, `repeat-step`, `repeat-gap`, `overlap: error | replace | keep` (default `error`), `overlap-mode: bounding-box | non-air` (default `bounding-box`), `repeat-overlap`, and `params: { ... }`.
- **Block cell notation:** `symbol[:direction[setting]]` (e.g. `Rp:e2`, `Cm:w-`, `Sp:e*`, `Dr:u*`, `Rt:e-`, `Ph:es`, `R:*7`, `Td:wu*`, `Ch:se Ch:sw`, `Rl:e+M`, `Cm:w+If:e=diamond`). A trailing number attaches a note (`H:e 1`).
- **Notes & inventories:** `1 = { inventory: [stack("cobblestone", items) >> pad(5)] } Some text` (or literal slots `['cobblestone:41', '', null]`).

The renderer draws the layout only; it does not simulate redstone.

## License

[MIT](LICENSE). Game assets are not included: `vp run assets` downloads them, and they belong to Mojang.
This project is not affiliated with or endorsed by Mojang or Microsoft.

The optional Vanilla Tweaks textures (`public/vanilla-tweaks*`) are not covered by the MIT license. They are used
under the [Vanilla Tweaks terms](https://vanillatweaks.net/terms/).

Credits: Vanilla Tweaks: https://vanillatweaks.net/
