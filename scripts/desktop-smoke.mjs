import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import process from "node:process";

const require = createRequire(import.meta.url);
const electronPath = require("electron");

const child = spawn(electronPath, ["."], {
  stdio: "inherit",
  env: { ...process.env, STRATUSNOTE_SMOKE: "1" },
});

child.on("exit", (code) => process.exit(code ?? 0));
