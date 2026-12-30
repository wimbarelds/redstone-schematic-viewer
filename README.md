# Redstone TextSchematics

> **Note:** this repository was "vibe-coded": the code, schematic format and documentation were written by an AI
> assistant under human direction. Review it before relying on it.

**Live site:** https://wimbarelds.github.io/redstone-schematic-viewer/

Renders plain-text 3D composable redstone schematics with the game's block models. The code that draws those is based on
[deepslate](https://github.com/misode/deepslate) by Misode.

    vp install
    vp run assets   # downloads game assets: once after cloning, and after changing their version
    vp dev
    vp test         # runs expression, parser, composer, and library validation tests
    vp check        # format, lint and type-check (--fix to apply)
    vp run build    # check, then build
    vp run validate # looks for mistakes in the schematics
    vp run hash     # tells which schematics give other blocks than before
    vp run simplify # writes out the blocks of a schematic

The project uses [Vite+](https://viteplus.dev).

Schematics live in `schematics/<tier>/` (`components/`, `builds/`). Single-variant schematics are `.txt` files directly inside a tier folder; multi-variant families live in a subfolder (e.g. `schematics/components/shulker-loader/standard.txt` and `chest-output.txt`).

### Checking schematics after a change of the syntax

These work on all schematics, or on those with a name, folder or part of it after the command, such as
`vp run hash mob-farm`. The first two try the default params, and each param at its limits and options.

- `vp run validate` shows the errors and warnings, with their lines. It fails if there are errors.
- `vp run hash --save` remembers a hash of what each schematic comes down to, in `_local/schematic-hashes.json`.
  After that, `vp run hash` compares with it, and says which schematics changed, for which values of their params.
  Below each it lists what is different, with the same changes taken together: `102x  stone_bricks -> smooth_stone`,
  or `9x  hopper: facing west -> east`. For one schematic (`vp run hash mob-farm`) it lists all of that.
  Only blocks, their states and notes count. Names, symbols, the order of the text and empty space around it do not.
  So: save, change the syntax, see what is affected, and rewrite that until nothing has changed.
- `vp run simplify mob-farm platforms=6` writes out all blocks, with every state they have in the game, as a single
  slice without logic. That is what the hash is made of, and it is a schematic by itself.

Game assets come from [misode/mcmeta](https://github.com/misode/mcmeta), at the Minecraft version set in
`scripts/assets.ts`. They are downloaded only by `vp run assets`; the built site serves its own copy.

## Using the app

- **Browse:** search the library by name, category, tag, author or block, with filters for each of them.
  Picking a schematic opens it in a tab. This is where a first visit starts, and where the name of the app leads.
- **Tabs:** every schematic is open in a tab of its own, along the top, with its own undo history. They are still there
  after a reload. A dot means changes that are not saved. The plus starts a new schematic.
- **Source and Build:** two ways to work on the same schematic. The switch is above the panel on the left, and the app
  remembers it. A link can choose too, with `?mode=source` or `?mode=build`.
- **Source:** edit the text beside the scene, with completion and highlighting. Hover a block for its state, in the
  corner of the scene, and its notes. Click a block to find it in the source, or
  put the caret on any part of the source to outline its blocks: they stay selected until you select something else
  or click beside the build. Ctrl+click on an import opens it in its own tab. The parts button opens a tree of what the build is made of:
  click an eye to hide or show a part and all that is inside it, or Alt+click it to see only that part. Blocks that a hidden part had replaced come
  into view. Point at a part to outline its blocks, or click the icon behind it to go to where it is written. The lock beside the eye lets the pointer go through a part, to what is behind it. It
  starts as the schematic has it with `locked: true`, and clicking it does not change the text.
- **Build:** work on the parts. They are in the tree on the left, and as pictures in the ribbon below the scene.
  - Click a part to see and change its name, position, turn, mirror, repeat and whether it is locked, all of which is saved in the schematic. The arrow keys move it in the horizontal
    plane, Page Up and Page Down move it up and down (hold Shift for 5 blocks), and Delete removes it. Shift or Ctrl+click
    selects several, which can become one part with **Group**.
  - Double click a part, or **Focus** while it is selected, to see only that part and what it is made of. Escape goes out again, and so does a double click
    beside the build. Alt+scroll goes to smaller and larger parts at the pointer. The ribbon has what is inside the selected part. Of a part that is repeated you see one copy, and choose which. An import opens in its own tab.
  - **Edit slice**, or a double click on a slice, shows it as a grid, as it is in the text, with the 3D view beside it, below it or not at
    all. Select one or more cells, then pick a block from the legend or from all blocks of the game. What can be set about the selected
    blocks is below that list, in the panel on the left. The grid goes on around the slice: put something there and it grows, and take the last block of a
    side away and it gets smaller again. Drag what is selected to move it, or use Ctrl and the
    arrow keys. If there are other blocks there, you choose whether to replace them, swap places or keep them. Drag with the right or middle button to move it, scroll to zoom, and **Reset**, in the bar at the bottom, fits it to the window. That bar also goes to
    the other layers, as Page Up and Page Down do. A block that is
    not in the legend yet gets a symbol, for which there are some suggestions.
  - **Show in source text** goes to where a part is written.
- **The scene:** the bar at the bottom has **Focus** for what is selected, **Reset**, and **2D**, which goes through the front, right, back,
  left and top. The layers button shows a single layer, or the build from a layer up or down; layers count from 0, as positions do.
  **Explode** pulls the parts away from each other.
  **Fly** moves you through the build like a spectator in Minecraft: look with the mouse, move with WASD, Space and
  Shift, scroll to change speed and press Escape to stop.
  Drag the dividers to resize the panels, or hide the one on the left.
- **Notes and materials** are tabs below the scene. **Materials** counts the blocks on show, except air and bedrock: click one to outline it in the scene.
  Blocks with a note have a frame in the colour of that note, unless it is only an inventory, which shows when you hover the block: point at a note in the list to make its blocks stand out. **Pins** hides them.
- **Settings**, behind the gear: hitboxes, legend symbols in the materials, Vanilla Tweaks textures, how dark the sides of blocks and the corners between them are, and how the block under the pointer is outlined.
- **Saving:** Ctrl+S or **Save to library** saves to where the schematic came from: online, or in this browser. It asks
  for a place if there is none yet, as **Save a copy** always does. A dot on the button and on the tab means that there are changes, which **Changes** in Source shows. If you run the app with `vp dev`, it writes the schematics of this repository to their files in
  `schematics/`.
- **Your library:** saving keeps a schematic online if you are signed in, and otherwise in this
  browser. **Export zip**, under **Yours** on the Browse page, downloads all that you saved or added. **Export Litematica** downloads the schematic that is
  open, with its settings as they are now, as a `.litematic` file for that mod. That has the blocks, what is in them, item frames, minecarts and mobs,
  but not the text of the notes. The app asks before
  unsaved edits are lost, and saving under an existing name replaces it.
- **Browse:** **Curated** is what comes with the app and **Yours** what you saved or added. Open a schematic in a new
  tab with the middle mouse button or Ctrl+click.
- **Community:** everything saved online is public, and shows up under **Community** when browsing. **Add to your
  library** makes a copy, along with the parts it uses, so your builds stay as they are when the original changes.
- **Vanilla Tweaks:** the checkbox in the settings switches to the packed textures. To rebuild them from a downloaded pack, run
  `scripts/vanilla-tweaks.ps1 -ZipPath <pack.zip>` from the repository root.

## Links

The address bar links to the schematic on show, for example `/builds/tileable-storage` or `/components/shulker-loader/chest-output`. What is saved online has the name of its owner in front, as in `/community?s=@etho/components/clock`. The build makes an HTML file for each page and each schematic that comes with the app, with a title and a description of its own ([pages.ts](scripts/pages.ts)). Links from before, with a `#`, go on to the new address. Schematics saved in your browser have no link, but come back when you reload the page. Edits are not part of the link.

## Code

Each folder in `src/` is about one thing, with its tests beside it. `main.ts` ties them together.

- `language/`: the schematic format, from text to blocks in place. It knows nothing of the page.
- `minecraft/`: the game's blocks, items, textures and models. `models/` has those that are not in its assets.
- `scene/`: drawing blocks, the camera, the bar below it and fly mode.
- `deepslate/`: models, item icons and shaders, taken over from [deepslate](https://github.com/misode/deepslate).
- `editor/`: the text field with highlighting, completion, several carets, links to definitions and renaming.
- `library/` and `online/`: where schematics come from and are saved, here and on the server.
- `build/`: working on a schematic by its parts, with the tree, the ribbon and the slice editor.
- `panels/`, `browse/` and `ui/`: the other parts of the page. `workspace.ts` has the tabs that are open.
- `styles/`: the colours and sizes, and what is shared. The styles of a part of the page are in a file next to its
  code. `styles/index.css` lists them all and explains the layers.

## Server

Accounts and shared schematics need a small server, in `server/`: a [Cloudflare Worker](https://developers.cloudflare.com/workers/)
with a [D1](https://developers.cloudflare.com/d1/) (SQLite) database. Without it the app still works, saving in the browser only.

To run it on your own computer, next to `vp dev`:

    vp run server   # http://localhost:8787, with test accounts to sign in as

`vp dev` passes requests on to it. While it is not running, you see what is shared on the live server instead, but can't
sign in or save online.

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

- **Header:** First `#` line is the title; optional `tier: component|build` and `variant:`, the attributes below, and `tags:` for any other words to find it by (`tags: timing, water-flush`, without spaces).
  - `category:` is one word of your choice. In use are `clocks`, `logic`, `signals`, `storage` and `transport`.
  - `layout: vertical|horizontal|3d` is the shape: standing up and one block deep, flat on the ground, or neither.
  - `author:` is who designed it, or several names with commas.
- **Description:** `description:` holds indented lines of free text about the schematic, such as how it works or in which order to build it. It shows below the title. A blank line starts a new paragraph, `- ` a bullet and `1. ` a numbered step.
- **Indentation & section order:** Sections use space-indented blocks in top-down order: header → `description:` → `imports:` → `params:` → `derived:` → `legend:` → definitions (`slice` / `shape` / `subcomponent`) → `build:` → `notes:`. Out-of-order sections are errors, as are options that do not exist, a name that is declared twice in one scope, and a legend symbol with the name of a block or of anything else; referencing a name before it is declared is an error (except `notes:` at the bottom).
- **Parameters & derived values:**
  - `params:` declares live UI controls (`delay-ticks = 64 { min: 8, max: 2560, step: 8 }`).
  - `derived:` evaluates expressions and `>>` pipe chains (`items = delay-ticks / 8 >> round >> clamp(1, 320)`). All binary operators require surrounding spaces; `_` acts as a pipe placeholder (`>> stack("cobblestone", _)`).
- **Slices:** `slice ["name" | as "label"] { plane: xy | xz | zy }:` holds indented pipe-delimited table rows (`| S | Rp:e2 | . |`; blank cells or `.` are air). Blank lines between indented rows stack additional layers along the plane's orthogonal axis (`+z` for `xy`, `+x` for `zy`; those of `xz` go down, with the top layer first). `stack: -z` in the options turns that around, or `-x` or `-y` for the other planes. A line `as "roof"` above a layer labels it and the layers after it, up to the next label. Cells support `{expr}` interpolation (`Rp:e{rem}`, `H[facing={output-facing}]`) and raw Minecraft blockstate overrides (`Cb[lit=true]`, `Cp[level=7]`).
- **Shapes:** `shape ["name" | as "label"] { plane: xy | xz | zy }:` draws blocks instead of writing them out. Only an outline can do without a `plane:`. It can have `params:` and `derived:` of its own, followed by lines that are drawn in order:
  - `draw "octagon" { params: { size: 41 }, fill: smooth_stone, border: stone_bricks }` adds a shape, and `punch "circle" { params: { size: 11 }, border: glass }` cuts one out of everything above it. `block: stone` is for all of it, instead of the two. The blocks can be symbols of the legend, with the notation of a slice: `fill: Sa:u`.
  - Ready-made are `rectangle`, `diamond`, `octagon` and `circle`, with `size` (9, or two numbers such as `[9, 5]` along the axes of the plane) and, for an octagon, `corner`. `polygon [[0, 0], [6, 0], [3, 5]]` goes through points of your own, which are the blocks in its corners.
  - Everything is centered on the first shape, except polygons, which stay where their points are. `at: [x, z]` puts the lowest corner somewhere else, or moves the points of a polygon.
  - `diagonals: joined` makes the blocks of a border touch side by side, as fences and walls need, instead of `open`, where they can touch at only a corner.
  - `repeat: 7` runs a line seven times, with `repeat-index` (from 0) in its other options to make each copy different: `draw "diamond" { repeat: 7, params: { size: 15 - 2 * repeat-index }, border: "water:" + (repeat-index + 1) }` draws a ring for each level of the water.
  - Shapes can `draw` and `punch` other shapes, also from an import (`draw "castle.tower"`). A shape is drawn with the blocks it has, except where the line gives others: `border: glass` changes the edge and keeps the rest.
  - A shape without blocks is an outline. The ready-made ones are, so they need a block when you draw them.
  - `insert "rectangle" { plane: xz, params: { size: [5, 3] }, fill: stone, border: glass }` places a shape without defining one first. `plane`, `block`, `fill`, `border` and `diagonals` work for every shape that you insert.
- **`build:`** holds what a schematic places, also if that is a single slice. A file can go without it if it only has named parts for others to import. The Viewer then shows those next to each other.
- **Composition (`imports:`, `subcomponent`, `build`):**
  - `imports:` (top-level only) binds library schematics (`clock = "components/etho-hopper-clock/horizontal"`). A dot picks one part of it, a subcomponent, named slice or shape, in quotes: `insert "fan.inner-loop"`. The part keeps the legend and parameter defaults of its own file, and `params:` sets what the subcomponent itself declares.
  - `subcomponent "name" { stack: z }:` defines a reusable assembly; `build:` is the root scene. `stack:` puts what has no `at:` one after another in the order of the text: `x` to the east, `z` to the south, and `y` from the top down, like the layers of a slice. With a minus (`-x`) it goes the other way. A subcomponent may declare its own `params:`, `derived:`, `legend:` and local named `slice`s (in that order) before its body of `insert` lines and inline `slice:` and `shape:` blocks.
  - `insert <target> { ... }` places a local slice, shape or subcomponent, an imported schematic, or one block: a Minecraft block ID or a symbol of the legend (`insert "smooth_stone" { repeat: { x: 6, z: 4 } }`, `insert Sa:u`). `insert "air"` with `overlap: replace` clears blocks, in every `overlap-mode`.
  - **Names and labels:** `slice "wall"` defines a slice for an `insert` to place, and `slice as "wall"` places it right there. `as "..."` is a label on what is placed, for the list of parts and for Build: `insert "circle" as "floor" { ... }`, `slice as "wall" { ... }:`, `shape as "roof" { ... }:`, and `as "..."` above a layer of a slice. In a subcomponent, a slice with a name that nothing inserts gets a warning.
  - `if (condition):` places what is indented below it only when the condition is true. `else-if (condition):` and `else:` can come after it, and an `if` can be in another one. They work in a `build:` and in a `subcomponent`.
  - `params:` on an `insert` must name parameters that the target declares. They are read for each repeated copy, with `repeat-index-x`, `repeat-index-y`, and `repeat-index-z` always available (`0` on non-repeating axes), plus `repeat-index` on single-axis repeats.
  - Options: `at: [x, y, z]`, `rotate: 90cw | 90ccw | 180 | 270`, `flip: x | z`, `repeat: N | { x: 3, -z: 5 } | [{ count: 8, step: [1, 0, 1] }]`, `repeat-step`, `repeat-gap`, `overlap: error | replace | keep` (default `error`), `overlap-mode: bounding-box | non-air` (default `bounding-box`), `repeat-overlap`, `locked: true` (the pointer goes through to what is behind; also on a `slice`), and `params: { ... }`. A slice or shape that is placed where it is written takes them too, except `params:`.
- **Lists:** `[wide, deep] = size` in `params:` or `derived:` gives each item its own name. `colors = ["white", "orange", "red"]`, and `colors[index]` picks one. The first is `colors[0]`, like `repeat-index`. Join text and numbers with `+`: `Sg = colors[index] + "_stained_glass"`, `"water:" + level`.
- **Values and scopes:** block IDs are built-in values, so `legend:` entries and parameters can use them unquoted (`Sk = sticky-block`). So are the symbols of the legend, and both can have the notation of a cell (`Sa:u`, `Cb[lit=true]`), but not in quotes. A subcomponent sees its own names, then the document's; `inner.`, `outer.` and `global.` pick one explicitly. Choose between values with `a ? b : c`, for example `repeat-index >> even ? slime_block : honey_block`.
- **Block cell notation:** `symbol[:direction[setting]]` (e.g. `Rp:e2`, `Rp:e2=*` for a repeater that is locked and powered, `Cm:w-`, `Sp:e*`, `Dr:u*`, `Cb:*`, `N:*`, `Rt:e-`, `H:d-` for a disabled hopper, `Ph:es`, `R:*7`, `Td:wu*`, `St:eu` for upside-down stairs (corners join by themselves), `Ch:se Ch:sw`, `Rl:e+M`, `Wa:3` for water that flowed 3 blocks, `Cr:ue` for a crafter facing up with its top to the east, `Cm:w+If:e=diamond`, `To+Sh:e`, `Pd:d` for dripstone that hangs down, `Bc:u` for bubbles that lift, `L:*` for a lit lamp). A `~` at the end puts a block in water (`Cs:~`, `Pr:n*~`). A trailing number attaches a note (`H:e 1`).
- **Notes & inventories:** `1 = { inventory: [stack("cobblestone", items) >> pad(5)] } Some text` (or literal slots `['cobblestone:41', '', null]`). `[] >> add("stick", 4)` puts an item in that many slots, and `>> pad(9)` fills up with empty ones. An item can also be written by its title in the game (`'Hay Bale:41'`). ``id`hay_block` `` and ``item`Hay Bale` `` do the same as quotes, but come with suggestions, and are checked where they are written. What is in a potion or on a tipped arrow is written as in the game: `'splash_potion[potion_contents=infested]'`. A note on a block in a subcomponent can use the parameters of that subcomponent, so `inventory: [item + ":41"]` shows the item of each copy. On a boat, `{ passengers: ["zombie"] }` puts one or two mobs in it, the first in front. From the notes of an import only the inventories and passengers come along, not the text.

The renderer draws the layout only; it does not simulate redstone.

## License

[MIT](LICENSE). Game assets are not included: `vp run assets` downloads them, and they belong to Mojang.
This project is not affiliated with or endorsed by Mojang or Microsoft.

The optional Vanilla Tweaks textures (`public/vanilla-tweaks*`) are not covered by the MIT license. They are used
under the [Vanilla Tweaks terms](https://vanillatweaks.net/terms/).

The code in `src/deepslate` comes from [deepslate](https://github.com/misode/deepslate), copyright (c) 2021 Misode, under
its own [MIT license](src/deepslate/LICENSE).

Credits: Vanilla Tweaks: https://vanillatweaks.net/
