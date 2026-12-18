# Redstone schematic viewer

> **Note:** this repository was "vibe-coded": the code, schematic format and documentation were written by an AI
> assistant (Claude) under human direction. Review it before relying on it.

**Live site:** https://wimbarelds.github.io/redstone-schematic-viewer/

Renders plain-text 2D redstone schematics with the game's block models, using [deepslate](https://github.com/misode/deepslate).

    vp install
    vp run assets   # downloads game assets, needed once after cloning
    vp dev
    vp check        # format, lint and type-check (--fix to apply)
    vp run build    # check, then build

The project uses [Vite+](https://viteplus.dev).

Schematics live in `schematics/*.txt`; each file shows up in the picker. The first `#` line is its name,
and two header lines place it: `category: Clocks and timers` and `complexity: easy|medium|hard`.

## Format

- Sections: `view: side|top`, optional `ground: block_id` (a floor under a top view), `legend:` (`symbol = block_id`), `grid:`, and optional `notes:` (`1 = text`).
- Cell: `symbol[:direction[setting]]`, separated by spaces. `.` is air. A number after a cell attaches that note.
- Directions: `n e s w u d`. Side view: east is right, south is toward you. Top view: north is up.
- Direction is where a hopper, dropper, dispenser or piston outputs, where a repeater, comparator or observer
  sends its signal, and which way a torch, lever or button sticks out from its support.
- Rails: `rail:e` or `rail:n` for the axis, `rail:ne` for a curve, `rail:e^` to climb east, `powered_rail:e*`
  when powered.
- Minecarts: `minecart`, `chest_minecart`, `hopper_minecart`, `furnace_minecart`, `tnt_minecart`. Put one on
  a rail with `+`, as in `Rl:e+M`.
- Inventories: a note can start with one, `1 = {inventory:['cobblestone:41', 'name_tag', '']} Some text`. There is
  one entry per slot, `''` for empty, `null` (unquoted) for a disabled crafter slot, and the quantity defaults to 1. Nine slots show as 3×3, otherwise rows of up
  to nine. `1:` works as well as `1 =`.
- Settings: repeater delay `1`-`4`, comparator `=` or `-`, lever or torch `*` for on (a torch is drawn lit either way).
- Redstone dust is at power 0 unless given a level: `R:*7` is 7 and `R:*` is 15.
- Item frames: `If:e` faces east, `If:e=diamond` holds an item, and `Cm:w+If:e` puts one in the same cell as a block.
- Double chest: the second letter points at the other half. `Ch:se Ch:sw` is one chest facing south. A side view
  can only draw halves lying east and west of each other.
- Trapdoors and `quartz_slab` sit in the bottom half of their cell, or the top half with `u`.

The renderer draws the layout only; it does not simulate redstone.

## License

[MIT](LICENSE). Game assets are not included: `vp run assets` downloads them, and they belong to Mojang.
This project is not affiliated with or endorsed by Mojang or Microsoft.
