# Open questions

Choices that are Wim's to make, collected from reviews by Neon (Gemini) and Claude. The numbers are those of the first list. What is decided and done is at the end.

## To decide

Nothing at the moment.

## For later

- **32.** Notes inside a subcomponent, as part of deeper nesting.

## Decided and done

| Question                                 | What it is now                                                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Legend with a name that exists        | An error, for blocks, params, derived values and imports. Also for a symbol of the document in the legend of a subcomponent.             |
| 2. Blocks of a shape in another shape    | It keeps them. `block:`, `fill:` and `border:` give it others.                                                                           |
| 3. A corner that is too large            | An error when the line has only plain numbers.                                                                                           |
| 4. Shared schematics with variants       | One tile, and the variants in the Viewer. Over a direct link, they need the new version of the server.                                   |
| 5. Reloading what only this browser has  | Comes back, without being in the address.                                                                                                |
| 6. Filters after making the window wider | Unfold.                                                                                                                                  |
| 7. Parts list                            | Only the tint.                                                                                                                           |
| 8. Ellipses                              | Nothing to decide, it was a fix.                                                                                                         |
| 9. Folders                               | The four moves.                                                                                                                          |
| 10. A `build:`                           | Needed for anything that is placed. A file with only parts shows them, with a remark above it.                                           |
| 11. Tabs of Browse                       | Community has a file of its own.                                                                                                         |
| 12. deepslate                            | In `src/deepslate`, only what the app uses, with its licence.                                                                            |
| 13. Panel sizes                          | `layout.ts` puts them back too.                                                                                                          |
| 14. Undo in the Composer                 | Every change is one step, also with the focus on the scene.                                                                              |
| 15. Two fingers                          | Pinch to zoom, and move with both.                                                                                                       |
| 16. Top of the page on a phone           | Two rows. Export zip is under Yours in Browse. The parts list starts closed.                                                             |
| 17. Messages                             | Below the scene. Good news for four seconds, mistakes in red until you close them.                                                       |
| 18. Layers                               | From 0.                                                                                                                                  |
| 19. A new look for the Composer          | It became Build, next to Source, after sixteen design concepts.                                                                          |
| 20. First visit                          | Browse.                                                                                                                                  |
| 21. Browse                               | As it was. A space in a tag is an error, and the curated ones have dashes.                                                               |
| 22. Copy link                            | Also for curated schematics.                                                                                                             |
| 23. Saving                               | The button saves in place, with a dot for changes, and the browser asks before closing. "Save a copy" is new, for saving elsewhere.      |
| 24. Notes and materials                  | Two tabs, notes first.                                                                                                                   |
| 25. Words                                | Changed.                                                                                                                                 |
| 26. Leaving the text                     | Esc.                                                                                                                                     |
| 26. Focus on the scene                   | An outline when you get there with Tab.                                                                                                  |
| 27. Overlaps and air                     | `insert "air"` with `overlap: replace` always clears. Empty cells of a part do not with `non-air`, and `bounding-box` stays the default. |
| 28. Options that do not exist            | An error everywhere, which lists the ones that do.                                                                                       |
| 29. Messages                             | Each has its line, and says what to write. A mistake in an imported schematic is shown at its insert, with the line in the other one.    |
| 30. Fill and border of a shape           | `fill:` and `border:` on `draw` itself, and an error together with `block:`.                                                             |
| 31. A shape without a `plane:`           | An error, but not for an outline: it lies the way of the shape that draws it.                                                            |
| 33. Things to remove                     | Nothing. The help is to explain them better (34).                                                                                        |
| 34. The help                             | Seven topics with details to fold open, by Neon. It opens over the app, in a window of its own, or at `/help/<topic>`.                   |
| 35. The word subcomponent                | Stays.                                                                                                                                   |
| 36. Symbols outside of a slice           | They work wherever a block is named, with the same notation (`fill: Sa:u`), but not in quotes.                                           |
| 37. Labels                               | `as "..."` for what is placed, also above a layer, where it goes on until the next label. `slice "x"` defines and `slice as "x"` places. |
