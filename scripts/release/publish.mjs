import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { isAbsolute } from "node:path";
import { publicationTarget, readArchive } from "./archive.mjs";

const { GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, PACKAGE, RELEASE_DIR } =
	process.env;
const mode = process.argv[2];
assert(mode === "publish" || mode === "stage");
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

const url = `${registry}${name.replace("/", "%2f")}`;
const lookup = (url) =>
	fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
const response = await lookup(`${url}/${version}`);
if (response.status === 404) {
	const args = [
		"publish",
		archive.path,
		"--ignore-scripts",
		"--access=public",
		...(tag === "latest" ? [] : [`--tag=${tag}`]),
	];
	if (mode === "stage") {
		await stage(args);
	} else {
		execFileSync("npm", [...args, `--registry=${registry}`], {
			cwd: RELEASE_DIR,
			stdio: "inherit",
		});
	}
} else {
	assert(response.ok, `npm lookup for ${spec} returned ${response.status}`);
	const published = await response.json();
	assert.equal(published.dist?.integrity, integrity, `${spec} differs on npm`);
	console.log(`${spec} already published`);
}

async function stage(args) {
	assert(process.env.NODE_AUTH_TOKEN, "Missing npm-stage authorization");
	const current = await lookup(url);
	if (current.status !== 404) {
		assert(current.ok, `npm lookup for ${name} returned ${current.status}`);
		const { versions } = await current.json();
		assert.deepEqual(
			Object.keys(versions),
			["0.0.0-stage"],
			`${name} is not new`,
		);
	}
	const npm = (...args) =>
		execFileSync(
			"npm",
			["stage", ...args, `--registry=${registry}`, "--loglevel=error"],
			{
				cwd: RELEASE_DIR,
				encoding: "utf8",
			},
		);
	function pending() {
		const matches = JSON.parse(npm("list", name, "--json")).filter(
			(item) => item.packageName === name && item.version === version,
		);
		assert(matches.length <= 1, `Ambiguous staging records for ${spec}`);
		return matches[0];
	}
	let item = pending();
	if (!item) {
		npm(...args);
		item = pending();
	}
	assert(item, `Missing staging record for ${spec}`);
	assert(
		["validating", "staged"].includes(item.status),
		`Cannot approve ${spec}: ${item.status}`,
	);
	assert.equal(item.tag, tag, `Staged tag differs for ${spec}`);
	const download = npm("download", item.id).trim();
	const staged = readArchive(RELEASE_DIR, download);
	assert.equal(
		staged.integrity,
		integrity,
		`Staged archive differs for ${spec}`,
	);
	console.log(`${spec} (${tag}): ${item.status}, verified ${integrity}`);
}
