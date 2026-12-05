// Boots the tray daemon headlessly (fake microphone, no workspace window),
// checks the key parts, prints SMOKE JSON and exits 0/1.
// Requires a prior `npm run build`.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import process from "node:process";

const require = createRequire(import.meta.url);
const electronPath = require("electron");

const child = spawn(electronPath, ["."], {
  stdio: "inherit",
  env: { ...process.env, STRATUSNOTE_SMOKE: "dictation", STRATUSNOTE_TRAY_ONLY: "1" },
});

child.on("exit", (code) => process.exit(code ?? 0));
