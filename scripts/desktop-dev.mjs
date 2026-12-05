import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

const require = createRequire(import.meta.url);
const electronPath = require("electron");
const isWindows = process.platform === "win32";
const viteBin = path.join(process.cwd(), "node_modules", "vite", "bin", "vite.js");
const url = "http://127.0.0.1:5173";
const electronArgs = process.argv.slice(2);

let vite = null;
let electron = null;
let shuttingDown = false;
let serverReady = false;
let viteFailed = false;

function killTree(child) {
  if (!child || !child.pid || child.exitCode !== null) return;
  if (isWindows) {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  killTree(electron);
  killTree(vite);
  process.exit(code);
}

vite = spawn(process.execPath, [viteBin, "--port", "5173", "--strictPort"], {
  stdio: "inherit",
});

vite.on("exit", (code) => {
  viteFailed = true;
  if (!serverReady) {
    console.error(`The dev server exited (code ${code}). Is port 5173 already in use?`);
    shutdown(1);
  }
});

async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (viteFailed) throw new Error("The dev server stopped before it was ready.");
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The dev server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Vite did not start in time.");
}

try {
  await waitForServer();
  serverReady = true;
} catch (error) {
  console.error(error.message);
  shutdown(1);
}

electron = spawn(electronPath, [".", ...electronArgs], {
  stdio: "inherit",
  env: { ...process.env, VITE_DEV_SERVER_URL: url },
});

electron.on("exit", (code) => shutdown(code ?? 0));
electron.on("error", (error) => {
  console.error(error.message);
  shutdown(1);
});

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
