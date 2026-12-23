// Runs DueMate for the demonstration and ends with it: when the demo window
// is closed in any way, this input closes too. argv: <next bin> start ...
import { pathToFileURL } from "node:url";
process.stdin.on("end", () => process.exit(0)).on("error", () => process.exit(0)).resume();
process.argv.splice(1, 1);
await import(pathToFileURL(process.argv[1]).href);
