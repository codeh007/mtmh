import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publicVersions } from "./workspace.mjs";

function previousVersions(sha) {
	if (sha === "0".repeat(40)) return new Map();
	assert.match(sha, /^[a-f0-9]{40}$/);
	using base = mkdtempDisposableSync(join(tmpdir(), "mtmh-base-"));
	const archive = join(base.path, "manifests.tar");
	execFileSync("git", [
		"archive",
		`--output=${archive}`,
		sha,
		"pnpm-workspace.yaml",
		":(glob)**/package.json",
	]);
	execFileSync("tar", ["-xf", archive, "-C", base.path]);
	return publicVersions(base.path);
}

const { BEFORE_SHA, GITHUB_OUTPUT, GITHUB_SHA, RELEASE_DIR } = process.env;
assert.equal(
	execFileSync("git", ["rev-parse", "HEAD"]).toString().trim(),
	GITHUB_SHA,
);
assert.equal(
	execFileSync("git", [
		"status",
		"--porcelain",
		"--untracked-files=all",
		"--",
		"pnpm-workspace.yaml",
		":(glob)**/package.json",
	]).length,
	0,
	"Unexpected workspace changes",
);
if (BEFORE_SHA) {
	const before = previousVersions(BEFORE_SHA);
	const checked = JSON.parse(readFileSync(join(RELEASE_DIR, "checked.json")));
	const packages = checked.filter(
		({ name, version }) => before.get(name) !== version,
	);
	if (packages.length) {
		const paths = packages.map(({ file }) => join(RELEASE_DIR, file));
		appendFileSync(
			GITHUB_OUTPUT,
			`packages=${JSON.stringify(packages)}\narchives<<EOF\n${paths.join("\n")}\nEOF\n`,
		);
	}
}
