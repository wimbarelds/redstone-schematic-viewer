# Redstone TextSchematics

> **Note:** this repository was "vibe-coded": the code, schematic format and documentation were written by an AI
> assistant under human direction. Review it before relying on it.

**Live site:** https://wimbarelds.github.io/redstone-schematic-viewer/

Renders plain-text 3D composable redstone schematics with the game's block models, using [deepslate](https://github.com/misode/deepslate).

    vp install
    vp run assets   # downloads game assets: once after cloning, and after changing their version
    vp dev
    vp test         # runs expression, parser, composer, and library validation tests
    vp check        # format, lint and type-check (--fix to apply)
    vp run build    # check, then build

The project uses [Vite+](https://viteplus.dev).

Schematics live in `schematics/<tier>/` (`components/`, `builds/`). Single-variant schematics are `.txt` files directly inside a tier folder; multi-variant families live in a subfolder (e.g. `schematics/components/shulker-loader/standard.txt` and `chest-output.txt`).

Game assets come from [misode/mcmeta](https://github.com/misode/mcmeta), at the Minecraft version set in
`scripts/assets.ts`. They are downloaded only by `vp run assets`; the built site serves its own copy.

## Using the app

- **Browse:** search the library by name, category, tag, author or block, with filters for each of them.
  Picking a schematic opens it in the Viewer.
- **Viewer:** Hover a block for its state, in the corner of the scene, and its notes,
  or edit the source beside the view, with completion and highlighting. Click a block to find it in the source, or
  put the caret on any part of the source to outline its blocks: they stay selected until you select something else
  or click beside the build. Drag the divider to resize the source
  panel, or hide it. The buttons on the scene fill the window with it,
  reset the view or show it in 2D.
  **Fly** moves you through the build like a spectator in Minecraft: look with the mouse, move with WASD, Space and
  Shift, scroll to change speed and press Escape to stop. The layers menu shows
  a single layer, or the build from a layer up or down. The parts button opens a tree of what the build is made of:
  click an eye to hide or show a part, or Alt+click it to see only that part. Point at a part to outline its blocks.
  Notes and materials
  are docked below the scene. **Materials** counts the blocks on show, except air and bedrock: click one to outline it in the scene.
  Blocks with a note have a frame in the colour of that note: point at a note in the list to make its blocks stand out.
  The gear opens the settings: notes, Vanilla Tweaks textures, and how the block under the pointer is outlined.
- **Composer:** place components and single blocks with **Add Component**, then move, rotate, flip,
  repeat or group them. With items selected, the arrow keys move them in the horizontal plane, Page Up and
  Page Down move them up and down (hold Shift for 5 blocks), Delete removes them and Escape clears the selection.
- **Saving:** Ctrl+S saves to where the schematic came from: online, or in this browser. It asks for a place if there
  is none yet. If you run the app with `vp dev`, it writes the schematics of this repository to their files in
  `schematics/`.
- **Your library:** **Save to Library** keeps a schematic online if you are signed in, and otherwise in this
  browser. **Export** downloads all that you saved or added as a zip. Unsaved edits are lost when you pick another
  schematic, and saving under an existing name replaces it.
- **Community:** everything saved online is public, and shows up under **Community** when browsing. **Add to your
  library** makes a copy, along with the parts it uses, so your builds stay as they are when the original changes.
- **Vanilla Tweaks:** the checkbox in the settings switches to the packed textures. To rebuild them from a downloaded pack, run
  `scripts/vanilla-tweaks.ps1 -ZipPath <pack.zip>` from the repository root.

## Links

The address bar links to the schematic on show, for example `#/builds/multi-level-selection-panel` or `#/components/shulker-loader/chest-output`. What is saved online has the name of its owner in front, as in `#/@etho/components/clock`. Schematics saved in your browser have no link, and edits are not part of the link.

## Server

Accounts and shared schematics need a small server, in `server/`: a [Cloudflare Worker](https://developers.cloudflare.com/workers/)
with a [D1](https://developers.cloudflare.com/d1/) (SQLite) database. Without it the app still works, saving in the browser only.

To run it on your own computer, next to `vp dev`:

    vp run server   # http://localhost:8787, with test accounts to sign in as

### Putting it online

1. Make a free [Cloudflare](https://dash.cloudflare.com/sign-up) account, then sign in and make the database:

       pnpm wrangler login
       pnpm wrangler d1 create redstone-schematics

   Put the `database_id` it prints in `server/wrangler.jsonc`, and check that `SITES` there is the address of the app.

2. Make the tables, and publish the server. The address it prints is needed below.

       pnpm wrangler d1 migrations apply DB --remote -c server/wrangler.jsonc
       pnpm wrangler deploy -c server/wrangler.jsonc

3. Register the app with [Discord](https://discord.com/developers/applications) (under OAuth2) and
   [GitHub](https://github.com/settings/developers) (as an OAuth app), with these addresses to return to:
   `<server>/auth/discord/callback` and `<server>/auth/github/callback`. Either one will do on its own.
4. Store the id and secret that each of them gives. Every command asks for the value:

       pnpm wrangler secret put DISCORD_ID -c server/wrangler.jsonc
       pnpm wrangler secret put DISCORD_SECRET -c server/wrangler.jsonc
       pnpm wrangler secret put GITHUB_ID -c server/wrangler.jsonc
       pnpm wrangler secret put GITHUB_SECRET -c server/wrangler.jsonc

5. In the GitHub repository, under Settings → Secrets and variables → Actions → Variables, set `API_URL` to the address
   of the server. The next deployment of the app uses it.

To download everything that is stored: `pnpm wrangler d1 export DB --remote --output backup.sql -c server/wrangler.jsonc`.

## Format (v2)

- **Header:** First `#` line is the title; optional `tier: component|build` and `variant:`, the attributes below, and `tags:` for any other words to find it by (`tags: timing, tileable`).
  - `category:` is one word of your choice. In use are `clocks`, `logic`, `signals`, `storage` and `transport`.
  - `layout: vertical|horizontal|3d` is the shape: standing up and one block deep, flat on the ground, or neither.
  - `author:` is who designed it, or several names with commas.
- **Indentation & section order:** Sections use space-indented blocks in top-down order: header → `imports:` → `params:` → `derived:` → `legend:` → definitions (`slice` / `subcomponent`) → `build:` → `notes:`. Out-of-order sections are errors, as is declaring a name twice in one scope; referencing a name before it is declared is an error (except `notes:` at the bottom).
- **Parameters & derived values:**
  - `params:` declares live UI controls (`delay-ticks = 64 { min: 8, max: 2560, step: 8 }`).
  - `derived:` evaluates expressions and `>>` pipe chains (`items = delay-ticks / 8 >> round >> clamp(1, 320)`). All binary operators require surrounding spaces; `_` acts as a pipe placeholder (`>> stack("cobblestone", _)`).
- **Slices:** `slice ["name"] { plane: xy | xz | zy }:` holds indented pipe-delimited table rows (`| S | Rp:e2 | . |`; blank cells or `.` are air). Blank lines between indented rows stack additional layers along the plane's orthogonal axis (`+z` for `xy`, `+y` for `xz`, `+x` for `zy`). Cells support `{expr}` interpolation (`Rp:e{rem}`) and raw Minecraft blockstate overrides (`Cb[lit=true]`, `Cp[level=7]`).
- **Composition (`imports:`, `subcomponent`, `build`):**
  - `imports:` (top-level only) binds library schematics (`clock = "components/etho-hopper-clock"`). A dot picks one part of it, a subcomponent or a named slice, in quotes: `insert "fan.inner-loop"`. The part keeps the legend, notes and parameter defaults of its own file, and `params:` sets what the subcomponent itself declares.
  - `subcomponent "name" { stack: z }:` defines a reusable assembly; `build:` is the root scene. A subcomponent may declare its own `params:`, `derived:`, `legend:` and local named `slice`s (in that order) before its `insert` / inline `slice:` body.
  - `insert <target> { ... }` places a local slice/subcomponent, imported schematic, or any Minecraft block ID as an implicit 1×1×1 component (`insert "smooth_stone" { repeat: { x: 6, z: 4 } }`). `insert "air"` with `overlap: replace` clears blocks.
  - `params:` on an `insert` must name parameters that the target declares. They are read for each repeated copy, with `repeat-index-x`, `repeat-index-y`, and `repeat-index-z` always available (`0` on non-repeating axes), plus `repeat-index` on single-axis repeats.
  - Options: `at: [x, y, z]`, `rotate: 90cw | 90ccw | 180 | 270`, `flip: x | z`, `repeat: N | { x: 3, -z: 5 } | [{ count: 8, step: [1, 0, 1] }]`, `repeat-step`, `repeat-gap`, `overlap: error | replace | keep` (default `error`), `overlap-mode: bounding-box | non-air` (default `bounding-box`), `repeat-overlap`, `interactive: false` (the pointer goes through to what is behind; also on a `slice`), and `params: { ... }`.
- **Lists:** `colors = ["white", "orange", "red"]`, and `colors[index]` picks one. The first is `colors[0]`, like `repeat-index`. Join text with `+`: `Sg = colors[index] + "_stained_glass"`.
- **Values and scopes:** block IDs are built-in values, so `legend:` entries and parameters can use them unquoted (`Sk = sticky-block`). A subcomponent sees its own names, then the document's; `inner.`, `outer.` and `global.` pick one explicitly. Choose between values with `a ? b : c`, for example `repeat-index >> even ? slime_block : honey_block`.
- **Block cell notation:** `symbol[:direction[setting]]` (e.g. `Rp:e2`, `Rp:e2=*` for a repeater that is locked and powered, `Cm:w-`, `Sp:e*`, `Dr:u*`, `Cb:*`, `N:*`, `Rt:e-`, `Ph:es`, `R:*7`, `Td:wu*`, `St:eu` for upside-down stairs (corners join by themselves), `Ch:se Ch:sw`, `Rl:e+M`, `Wa:3` for water that flowed 3 blocks, `Cr:ue` for a crafter facing up with its top to the east, `Cm:w+If:e=diamond`, `To+Sh:e`). A trailing number attaches a note (`H:e 1`).
- **Notes & inventories:** `1 = { inventory: [stack("cobblestone", items) >> pad(5)] } Some text` (or literal slots `['cobblestone:41', '', null]`).

The renderer draws the layout only; it does not simulate redstone.

## License

[MIT](LICENSE). Game assets are not included: `vp run assets` downloads them, and they belong to Mojang.
This project is not affiliated with or endorsed by Mojang or Microsoft.

The optional Vanilla Tweaks textures (`public/vanilla-tweaks*`) are not covered by the MIT license. They are used
under the [Vanilla Tweaks terms](https://vanillatweaks.net/terms/).

Credits: Vanilla Tweaks: https://vanillatweaks.net/
