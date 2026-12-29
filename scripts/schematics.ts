// Runs the commands in schematic-commands.ts. Those use the code of the app, which only Vite can load.
import { runnerImport } from "vite-plus";

const { module } = await runnerImport<typeof import("./schematic-commands.ts")>(
  "./scripts/schematic-commands.ts",
  { configFile: false, logLevel: "error" },
);
const [command = "", ...args] = process.argv.slice(2);
process.exitCode = module.run(command, args);
