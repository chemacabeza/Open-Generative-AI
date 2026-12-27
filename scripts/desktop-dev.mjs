// Opens the staged desktop app with its own profile in .desktop-dev, away from your real library.
import { spawn } from "node:child_process";
import path from "node:path";
import electron from "electron";

const root = path.resolve(import.meta.dirname, "..");
const profile = Object.fromEntries(["CONFIG", "DATA", "STATE", "CACHE"].map((kind) => [`XDG_${kind}_HOME`, path.join(root, ".desktop-dev", kind.toLowerCase())]));
spawn(electron, [path.join(root, "desktop/.stage/app"), ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, ...profile } }).on("exit", (code) => process.exit(code ?? 1));
