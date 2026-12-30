import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { lookup, publicationTarget, readArchive, report } from "./archive.mjs";

const { GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, PACKAGE, RELEASE_DIR } =
	process.env;
const mode = process.argv[2];
assert(mode === "publish" || mode === "stage");
assert(["push", "schedule", "workflow_dispatch"].includes(GITHUB_EVENT_NAME));
assert.equal(process.env.GITHUB_REPOSITORY, "codeh007/mtmh");
assert.equal(process.env.GITHUB_REF_PROTECTED, "true");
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
assert.equal(record.tag, tag);
const current = await lookup(name);
const published = current?.versions[version];
const flags = ["--ignore-scripts", "--access=public", `--registry=${registry}`];
const trust = `A maintainer can authorize ${name} with \`npm trust github ${name} --repo codeh007/mtmh --file ci.yml --env npm-publish --allow-publish\`. The next scheduled run will retry.`;
const head = execFileSync(
	"git",
	["ls-remote", "--exit-code", "origin", GITHUB_REF],
	{ encoding: "utf8" },
).split("\t")[0];
if (published) {
	assert.equal(published.dist?.integrity, integrity, `${spec} differs on npm`);
	assert.equal(current["dist-tags"][tag], version, `Verify ${tag} for ${spec}`);
	report(`Already published: ${spec}`);
} else if (head !== GITHUB_SHA) {
	report(`Skipped ${spec}: main has advanced`);
} else if (mode === "stage") {
	if (current) {
		report(`Skipped ${name}: already registered. Rerun to publish.`);
	} else {
		assert(process.env.NODE_AUTH_TOKEN, "Missing npm-stage authorization");
		const cwd = mkdtempSync(join(RELEASE_DIR, "init-"));
		writeFileSync(
			join(cwd, "package.json"),
			JSON.stringify({
				name,
				version: "0.0.0-stage.0",
				description:
					"Name reservation for npm trusted publishing. Do not approve or install.",
				license: "MIT",
				repository: packed.repository,
			}),
		);
		execFileSync("npm", ["stage", "publish", ".", "--tag=stage", ...flags], {
			cwd,
			stdio: "inherit",
		});
		report(`Reserved ${name}. Do not approve the empty stage. ${trust}`);
	}
} else {
	assert(current, `Missing package ${name}; rerun the release plan`);
	assert(!process.env.NODE_AUTH_TOKEN, "Direct publishing requires OIDC");
	assert.equal(
		current["dist-tags"][tag] ?? null,
		record.previous,
		`${tag} changed for ${name}; replan`,
	);
	const result = spawnSync(
		"npm",
		["publish", archive.path, `--tag=${tag}`, ...flags],
		{ cwd: RELEASE_DIR, encoding: "utf8" },
	);
	if (result.error) throw result.error;
	if (
		result.status !== 0 &&
		/\bENEEDAUTH\b/.test(result.stderr) &&
		Object.keys(current.versions).join() === "0.0.0-stage"
	) {
		report(`Waiting for npm trust: ${spec}. ${trust}`);
	} else {
		process.stdout.write(result.stdout);
		process.stderr.write(result.stderr);
		assert.equal(result.status, 0, `npm publish failed for ${spec}`);
		for (let i = 0; ; i++) {
			const pkg = await lookup(name);
			const remote = pkg?.versions[version];
			if (remote)
				assert.equal(
					remote.dist?.integrity,
					integrity,
					`${spec} differs on npm`,
				);
			if (remote && pkg["dist-tags"][tag] === version) break;
			assert(i < 8, `npm accepted ${spec}; cannot verify ${tag} yet`);
			await delay(Math.min(10_000 * 2 ** i, 60_000));
		}
		report(`Verified ${spec} (${tag}) — ${integrity}`);
	}
}
