import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const {
	BEFORE_SHA,
	GITHUB_OUTPUT,
	GITHUB_SHA,
	RELEASE_DIR = ".tmp/npm",
} = process.env;
const shaPattern = /^[a-f0-9]{40}$/;
const registry = "https://registry.npmjs.org/";

function git(...args) {
	return execFileSync("git", args, { encoding: "utf8" });
}

function archivePath(name, version) {
	assert.match(name, /^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*$/);
	assert.match(version, /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/);
	return join(
		RELEASE_DIR,
		`${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`,
	);
}

function integrity(archive) {
	return `sha512-${hash("sha512", readFileSync(archive), "base64")}`;
}

function pack() {
	const before = new Map();
	if (BEFORE_SHA && BEFORE_SHA !== "0".repeat(40)) {
		assert.match(BEFORE_SHA, shaPattern);
		for (const file of git("ls-tree", "-rz", "--name-only", BEFORE_SHA).split(
			"\0",
		)) {
			if (basename(file) !== "package.json") continue;
			const pkg = JSON.parse(git("show", `${BEFORE_SHA}:${file}`));
			if (!pkg.private) before.set(pkg.name, pkg.version);
		}
	}
	if (GITHUB_SHA)
		assert.equal(
			git(
				"status",
				"--porcelain",
				"--untracked-files=all",
				"--",
				":(glob)**/package.json",
			),
			"",
			"Unexpected manifest changes",
		);
	const packages = JSON.parse(
		execFileSync("pnpm", ["-r", "list", "--depth=-1", "--json"]),
	).filter((pkg) => !pkg.private);
	if (!packages.length) return;
	assert.equal(
		new Set(packages.map((pkg) => pkg.name)).size,
		packages.length,
		"Duplicate package name",
	);
	execFileSync(
		"pnpm",
		[
			"-r",
			...packages.map(({ name }) => `--filter=${name}`),
			"pack",
			"--config.ignore-scripts=true",
			"--pack-destination",
			RELEASE_DIR,
		],
		{ stdio: "inherit" },
	);
	const records = [];
	for (const { name, version } of packages) {
		const archive = archivePath(name, version);
		execFileSync("publint", ["--strict", archive], { stdio: "inherit" });
		if (BEFORE_SHA && before.get(name) !== version)
			records.push({ name, version, integrity: integrity(archive) });
	}
	if (!records.length) return;
	const paths = records.map(({ name, version }) => archivePath(name, version));
	appendFileSync(
		GITHUB_OUTPUT,
		`packages=${JSON.stringify(records)}\narchives<<EOF\n${paths.join("\n")}\nEOF\n`,
	);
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

	const response = await fetch(
		`${registry}${name.replace("/", "%2f")}/${version}`,
		{
			signal: AbortSignal.timeout(30_000),
		},
	);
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

if (GITHUB_SHA || BEFORE_SHA || process.argv[2] === "publish") {
	assert.match(GITHUB_SHA, shaPattern);
	assert.equal(git("rev-parse", "HEAD").trim(), GITHUB_SHA);
}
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
