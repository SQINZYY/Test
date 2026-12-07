// Baut die Erweiterung nach dist/ und packt sie als release/HandySpiegel.zip.
//   npm install
//   npm run build
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const dist = join(root, "dist", "HandySpiegel");
const release = join(root, "release");
const SCRCPY_VERSION = "3.3.3";

rmSync(join(root, "dist"), { recursive: true, force: true });
mkdirSync(join(dist, "icons"), { recursive: true });
mkdirSync(release, { recursive: true });

await esbuild.build({
  entryPoints: [join(src, "panel.ts")],
  outfile: join(dist, "panel.js"),
  bundle: true,
  format: "esm",
  target: "chrome110",
  legalComments: "none",
  logLevel: "info",
});

for (const file of ["manifest.json", "panel.html", "panel.css", "background.js"]) {
  copyFileSync(join(src, file), join(dist, file));
}
for (const icon of readdirSync(join(src, "icons"))) {
  if (icon.endsWith(".png")) copyFileSync(join(src, "icons", icon), join(dist, "icons", icon));
}

// scrcpy-Server (läuft auf dem Handy), unverändert von https://github.com/Genymobile/scrcpy/releases
copyFileSync(join(root, "vendor", `scrcpy-server-v${SCRCPY_VERSION}`), join(dist, "scrcpy-server.jar"));

const license = (path) => readFileSync(join(root, path), "utf8").trim();
writeFileSync(
  join(dist, "LIZENZEN.txt"),
  [
    "Handy-Spiegel enthält folgende Fremdsoftware:",
    "",
    `scrcpy-server.jar – scrcpy ${SCRCPY_VERSION} von Genymobile (https://github.com/Genymobile/scrcpy)`,
    "Lizenz: Apache License 2.0",
    "",
    "panel.js enthält Tango ADB / ya-webadb von Simon Chan (https://github.com/yume-chan/ya-webadb)",
    "Lizenz: MIT",
    "",
    "=".repeat(72),
    "",
    license("vendor/LICENSE-scrcpy"),
    "",
    "=".repeat(72),
    "",
    license("node_modules/@yume-chan/adb/LICENSE"),
    "",
  ].join("\n"),
);

const zip = join(release, "HandySpiegel.zip");
if (existsSync(zip)) rmSync(zip);
execFileSync("zip", ["-r", "-X", "-q", zip, "HandySpiegel"], { cwd: join(root, "dist") });
console.log(`Fertig: ${zip}`);
