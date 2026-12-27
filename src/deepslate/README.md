# From deepslate

The code in this folder comes from [deepslate](https://github.com/misode/deepslate) 0.26.2 (commit `d71011b`) by Misode,
under the [MIT license](LICENSE) next to it.

Only what this app draws with was taken over: block models, block states, the shapes the game has no model for, the item
icons, and the shaders. What is different from the original:

- Models give a list of quads. What draws whole structures is left out, as `src/scene/scene-model.ts` does that.
- Shapes of signs and beds are left out: the game has models for those by now.
- Items are always drawn as plain, new ones in a slot, so nothing reads their NBT.
- The renderer can be used from the outside: which projection it draws with is up to who calls it.
