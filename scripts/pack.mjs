import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { zipSync } from "fflate";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = path.join(root, "dist");
const releaseDir = path.join(root, "release");

// 1. Fresh production build
execFileSync(process.execPath, [path.join(root, "scripts", "build.mjs")], {
	cwd: root,
	stdio: "inherit",
});

// 2. Read manifest and verify only declared build outputs go into the Release ZIP
const manifestPath = path.join(dist, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const requiredFiles = ["manifest.json", manifest.main, manifest.backend, manifest.styles].filter(Boolean);

const archiveEntries = {};
let totalExpanded = 0;
for (const rel of requiredFiles) {
	const full = path.join(dist, rel);
	if (!fs.existsSync(full)) {
		throw new Error(`Missing build artifact for release ZIP: ${rel}`);
	}
	const bytes = new Uint8Array(fs.readFileSync(full));
	totalExpanded += bytes.byteLength;
	// LearnHarness official catalog expects manifest.json at the ZIP archive root
	archiveEntries[rel.replace(/\\/g, "/")] = bytes;
}

const zipped = zipSync(archiveEntries, { level: 9 });
const MAX_ZIP_BYTES = 16 * 1024 * 1024;
if (zipped.byteLength > MAX_ZIP_BYTES) {
	throw new Error(`Release ZIP exceeds 16 MiB LearnHarness limit (${zipped.byteLength} bytes).`);
}

fs.mkdirSync(releaseDir, { recursive: true });
const outFile = path.join(releaseDir, `${manifest.id}-v${manifest.version}.zip`);
fs.writeFileSync(outFile, zipped);

console.log(
	`Packed ${path.basename(outFile)} -> release/ (zip=${(zipped.byteLength / 1024).toFixed(1)}KB, expanded=${(totalExpanded / 1024).toFixed(1)}KB, entries=${Object.keys(archiveEntries).join(", ")})`,
);
