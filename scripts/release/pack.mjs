import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join, normalize, resolve } from "node:path";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
import { publicationTarget, readArchive } from "./archive.mjs";
import { publicVersions } from "./workspace.mjs";

const directory = resolve(process.env.RELEASE_DIR ?? ".tmp/npm");
const versions = publicVersions();
const checked = [];
mkdirSync(directory, { recursive: true });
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
		for (const patch of [pkg.dsh?.bundle?.patch ?? []].flat()) {
			assert(
				files.some(({ path }) => path === normalize(patch)),
				`${name} is missing ${patch}`,
			);
		}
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
