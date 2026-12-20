import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const { BEFORE_SHA, GITHUB_OUTPUT, GITHUB_SHA, RELEASE_DIR } = process.env;
const shaPattern = /^[a-f0-9]{40}$/;
const registry = "https://registry.npmjs.org/";

function git(...args) {
	return execFileSync("git", args, { encoding: "utf8" });
}

function archivePath(name, version) {
	assert.match(name, /^[a-z0-9][a-z0-9_.-]*$/);
	assert.match(version, /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/);
	return join(RELEASE_DIR, `${name}-${version}.tgz`);
}

function integrity(archive) {
	return `sha512-${hash("sha512", readFileSync(archive), "base64")}`;
}

function changedManifests() {
	if (BEFORE_SHA === "0".repeat(40)) return null;
	assert.match(BEFORE_SHA, shaPattern);
	if (
		spawnSync("git", ["cat-file", "-e", `${BEFORE_SHA}^{commit}`]).status !== 0
	) {
		git("fetch", "--no-tags", "origin", BEFORE_SHA);
	}
	const fields = git(
		"diff",
		"--name-status",
		"--diff-filter=AMRT",
		"--find-renames",
		"-z",
		BEFORE_SHA,
		GITHUB_SHA,
		"--",
		":(glob)**/package.json",
	).split("\0");
	const changes = new Map();
	for (let i = 0; i < fields.length - 1; i += 2) {
		const [status, path] = fields.slice(i, i + 2);
		if (status.startsWith("R")) {
			changes.set(fields[i + 2], path);
			i += 1;
		} else {
			changes.set(path, status === "A" ? null : path);
		}
	}
	return changes;
}

function pack() {
	const changes = changedManifests();
	if (changes?.size === 0) return;
	const packages = JSON.parse(
		execFileSync("pnpm", ["-r", "list", "--depth", "-1", "--json"], {
			encoding: "utf8",
		}),
	);
	const selected = new Map();
	for (const { path } of packages) {
		const file = relative(process.cwd(), join(path, "package.json"));
		if (changes && !changes.has(file)) continue;
		const {
			name,
			version,
			private: isPrivate,
		} = JSON.parse(git("show", `${GITHUB_SHA}:${file}`));
		if (isPrivate) continue;
		const oldFile = changes?.get(file);
		if (oldFile) {
			const before = JSON.parse(git("show", `${BEFORE_SHA}:${oldFile}`));
			if (!before.private && before.name === name && before.version === version)
				continue;
		}
		assert(!selected.has(name), `Duplicate package: ${name}`);
		selected.set(name, { version, archive: archivePath(name, version) });
	}
	if (!selected.size) return;
	execFileSync(
		"pnpm",
		[
			"-r",
			...Array.from(selected.keys(), (name) => `--filter=${name}`),
			"pack",
			"--config.ignore-scripts=true",
			"--pack-destination",
			RELEASE_DIR,
		],
		{ stdio: "inherit" },
	);
	const records = Array.from(selected, ([name, { version, archive }]) => ({
		name,
		version,
		integrity: integrity(archive),
	}));
	appendFileSync(GITHUB_OUTPUT, `packages=${JSON.stringify(records)}\n`);
}

async function publish({ name, version, integrity: expected }) {
	const archive = archivePath(name, version);
	const spec = `${name}@${version}`;
	assert.equal(integrity(archive), expected, `Digest mismatch for ${spec}`);
	const packed = JSON.parse(
		execFileSync("tar", ["-xOf", archive, "package/package.json"], {
			encoding: "utf8",
		}),
	);
	assert(
		packed.name === name && packed.version === version && !packed.private,
		`Expected a public archive for ${spec}`,
	);

	const response = await fetch(`${registry}${name}/${version}`, {
		signal: AbortSignal.timeout(30_000),
	});
	if (response.status !== 404) {
		assert(response.ok, `npm lookup for ${spec} returned ${response.status}`);
		const published = await response.json();
		assert.equal(published.dist.integrity, expected, `${spec} differs on npm`);
		console.log(`${spec} already published`);
		return;
	}
	execFileSync(
		"npm",
		[
			"publish",
			archive,
			"--ignore-scripts",
			"--access=public",
			`--registry=${registry}`,
			...(version.includes("-") ? ["--tag=next"] : []),
		],
		{ cwd: RELEASE_DIR, stdio: "inherit" },
	);
}

assert.match(GITHUB_SHA, shaPattern);
assert.equal(git("rev-parse", "HEAD").trim(), GITHUB_SHA);
switch (process.argv[2]) {
	case "pack":
		pack();
		break;
	case "publish":
		await publish(JSON.parse(process.env.PACKAGE));
		break;
	default:
		throw new Error("Expected pack or publish");
}
