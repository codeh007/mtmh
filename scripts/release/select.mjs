import assert from "node:assert/strict";
import {
	appendFileSync,
	existsSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import semver from "semver";
import {
	checkPlugin,
	isFirstPublish,
	lookup,
	report,
	tag,
} from "./archive.mjs";

const {
	GITHUB_OUTPUT,
	RELEASE_DIR = ".tmp/npm",
	RELEASE_PACKAGE = "all",
} = process.env;
const fix = process.argv[2] === "--fix";
assert(!fix || !process.env.GITHUB_ACTIONS);
const checked = JSON.parse(readFileSync(join(RELEASE_DIR, "checked.json")));
const selected = checked.filter(
	({ name, version }) =>
		RELEASE_PACKAGE === "all" || `${name}@${version}` === RELEASE_PACKAGE,
);
assert(
	selected.length || RELEASE_PACKAGE === "all",
	"No checked archive for the requested version",
);

const stage = [];
const publish = [];
let blocked = false;
for (const { directory, ...record } of selected) {
	const { name, version, integrity, file } = record;
	const spec = `${name}@${version}`;
	const manifest = join(directory, "package.json");
	try {
		assert(
			semver.valid(version) === version && !semver.prerelease(version),
			`Invalid release version: ${spec}`,
		);
		const pkg = await lookup(name);
		if (!pkg) {
			stage.push(record);
			report(`New name: ${spec} (${tag}) — requires npm trust`);
			continue;
		}
		const existing = pkg.versions[version];
		const previous = pkg["dist-tags"][tag] ?? null;
		if (existing && existing.dist?.integrity === integrity) {
			assert(
				previous && semver.gte(previous, version),
				`Verify ${tag} for ${spec}: found ${previous}`,
			);
			checkPlugin(pkg.versions[previous], { name, version: previous });
			report(`Already published: ${spec} (${tag}: ${previous})`);
			continue;
		}
		if (existing) {
			assert(existing.dist?.integrity, `Missing integrity for ${spec}`);
			assert(
				!previous || semver.gte(version, previous),
				`${spec} differs on npm; choose a version above ${previous}`,
			);
			const next = semver.inc(version, "patch");
			assert(!pkg.versions[next], `${name}@${next} already exists`);
			assert(
				fix,
				`${spec} differs on npm; propose ${next}. Run pnpm release:version and commit the changes.`,
			);
			const json = JSON.parse(readFileSync(manifest));
			assert(json.name === name && json.version === version);
			json.version = next;
			writeFileSync(manifest, `${JSON.stringify(json, null, "\t")}\n`);
			const guide = join(directory, "README.md");
			if (existsSync(guide)) {
				const text = readFileSync(guide, "utf8");
				writeFileSync(
					guide,
					text.replaceAll(
						file,
						file.replace(`-${version}.tgz`, `-${next}.tgz`),
					),
				);
			}
			report(`Updated ${spec} → ${next}`);
			continue;
		}
		assert(
			!previous || semver.gt(version, previous),
			`${spec} would roll ${tag} back from ${previous}`,
		);
		publish.push({ ...record, previous });
		report(
			`${isFirstPublish(pkg) ? "First OIDC publish" : "Publish"}: ${spec} (${tag})`,
		);
	} catch (error) {
		blocked = true;
		console.error(
			`::error file=${relative(process.cwd(), manifest)},line=3::${error.message}`,
		);
		report(`Blocked ${spec}: ${error.message}`);
	}
}

if (GITHUB_OUTPUT && process.env.GITHUB_EVENT_NAME !== "pull_request") {
	for (const [key, list] of Object.entries({ stage, publish })) {
		if (list.length)
			appendFileSync(GITHUB_OUTPUT, `${key}=${JSON.stringify(list)}\n`);
	}
	if (blocked) appendFileSync(GITHUB_OUTPUT, "blocked=true\n");
} else if (blocked) process.exitCode = 1;
