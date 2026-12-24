import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isAbsolute } from "node:path";
import { publicationTarget, readArchive } from "./archive.mjs";

const { GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, PACKAGE, RELEASE_DIR } =
	process.env;
assert.equal(GITHUB_EVENT_NAME, "workflow_dispatch");
assert.equal(GITHUB_REF, "refs/heads/main");
assert.match(GITHUB_SHA, /^[a-f0-9]{40}$/);
assert.equal(
	execFileSync("git", ["rev-parse", "HEAD"]).toString().trim(),
	GITHUB_SHA,
);

const record = JSON.parse(PACKAGE);
const { name, version, file, integrity } = record;
assert(isAbsolute(RELEASE_DIR));
const archive = readArchive(RELEASE_DIR, file);
const spec = `${name}@${version}`;
assert.equal(archive.integrity, integrity, `Digest mismatch for ${spec}`);
const packed = JSON.parse(
	execFileSync("tar", ["-xzOf", "-", "package/package.json"], {
		input: archive.tarball,
	}),
);
const { registry, tag } = publicationTarget(packed, record);

const url = `${registry}${name.replace("/", "%2f")}/${version}`;
const response = await fetch(url, {
	redirect: "error",
	signal: AbortSignal.timeout(30_000),
});
if (response.status === 404) {
	execFileSync(
		"npm",
		[
			"publish",
			archive.path,
			"--ignore-scripts",
			"--access=public",
			`--registry=${registry}`,
			...(tag === "latest" ? [] : [`--tag=${tag}`]),
		],
		{ cwd: RELEASE_DIR, stdio: "inherit" },
	);
} else {
	assert(response.ok, `npm lookup for ${spec} returned ${response.status}`);
	const published = await response.json();
	assert.equal(published.dist?.integrity, integrity, `${spec} differs on npm`);
	console.log(`${spec} already published`);
}
