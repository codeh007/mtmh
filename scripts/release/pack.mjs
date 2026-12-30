import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, matchesGlob, normalize, resolve } from "node:path";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
import { publicationTarget, readArchive } from "./archive.mjs";
import { publicVersions } from "./workspace.mjs";

const directory = resolve(process.env.RELEASE_DIR ?? ".tmp/npm");
const versions = publicVersions();
const checked = [];
mkdirSync(directory, { recursive: true });
function exportTargets(value) {
	return typeof value === "string"
		? [value]
		: Object.values(value ?? {}).filter((target) => typeof target === "string");
}

function checkFiles(pkg, files) {
	const published = files.map(({ path }) => normalize(path));
	for (const [name, value] of Object.entries(pkg.exports ?? {})) {
		for (const target of exportTargets(value)) {
			const pattern = normalize(target);
			assert(
				published.some((path) => matchesGlob(path, pattern)),
				`${pkg.name} export ${name} is missing ${target}`,
			);
		}
	}
	if (pkg.dsh?.client?.platform === "web") {
		assert(pkg.exports?.["./client"], `${pkg.name} is missing ./client`);
	}
	if (!pkg.dsh?.bundle) return;
	for (const patch of [pkg.dsh.bundle.patch].flat()) {
		assert(
			published.includes(normalize(patch)),
			`${pkg.name} is missing ${patch}`,
		);
	}
	const list = join(pkg.repository.directory, "screenshots.json");
	const screenshots = JSON.parse(readFileSync(list, "utf8"));
	assert(
		Array.isArray(screenshots) &&
			screenshots.length > 0 &&
			screenshots.length <= 8,
		`Expected 1–8 screenshots in ${list}`,
	);
	for (const image of screenshots) {
		assert(
			published.includes(image),
			`${pkg.name} is missing ${image} from ${list}`,
		);
	}
}
if (versions.size) {
	const output = execFileSync(
		"pnpm",
		[
			"-r",
			...versions.keys().map((name) => `--filter=${name}`),
			"pack",
			"--config.ignore-scripts=true",
			"--pack-destination",
			directory,
			"--json",
		],
		{ maxBuffer: 16 * 1024 * 1024 },
	);
	for (const record of [JSON.parse(output)].flat()) {
		const { name, version, filename, files } = record;
		assert.equal(
			versions.get(name),
			version,
			`Unexpected archive: ${filename}`,
		);
		versions.delete(name);
		const file = basename(filename);
		const { path, tarball, integrity } = readArchive(directory, file);
		assert.equal(filename, path);
		console.log(`Checking ${file}`);
		const { pkg, messages } = await publint({
			pack: { tarball },
			strict: true,
		});
		publicationTarget(pkg, record);
		checkFiles(pkg, files);
		for (const message of messages) console.error(formatMessage(message, pkg));
		assert(
			!messages.some((message) => message.type === "error"),
			`Invalid package: ${name}`,
		);
		checked.push({ name, version, file, integrity });
	}
	assert.equal(versions.size, 0, `Missing packages: ${[...versions.keys()]}`);
}
checked.sort((a, b) => a.name.localeCompare(b.name, "en"));
writeFileSync(join(directory, "checked.json"), JSON.stringify(checked));
if (checked.some(({ name }) => name !== "@mtmh/cloudflare"))
	execFileSync(process.execPath, ["scripts/release/consumer-types.mjs"], {
		stdio: "inherit",
		env: { ...process.env, RELEASE_DIR: directory },
	});
