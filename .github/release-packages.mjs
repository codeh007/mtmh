import { execFileSync, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
	appendFileSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

const {
	BEFORE_SHA,
	GITHUB_OUTPUT,
	GITHUB_REPOSITORY,
	GITHUB_SHA,
	RELEASE_DIR,
} = process.env;
const shaPattern = /^[a-f0-9]{40}$/;
const manifestPath = join(RELEASE_DIR, "manifest.json");

function requireThat(condition, message) {
	if (!condition) throw new Error(message);
}

function git(...args) {
	return execFileSync("git", args, { encoding: "utf8" });
}

function archiveRecord(name, version) {
	requireThat(
		typeof name === "string" && /^[a-z0-9_-][a-z0-9_.-]*$/.test(name),
		`Unsupported package name for a release filename: ${name}`,
	);
	requireThat(
		typeof version === "string" &&
			/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(version),
		`Invalid release version for ${name}: ${version}`,
	);
	return { name, version, filename: `${name}-${version}.tgz` };
}

function changedManifests() {
	if (BEFORE_SHA === "0".repeat(40)) {
		return new Map(
			git("ls-tree", "-r", "--name-only", "-z", GITHUB_SHA)
				.split("\0")
				.filter(Boolean)
				.map((path) => [path, null]),
		);
	}
	requireThat(
		shaPattern.test(BEFORE_SHA),
		`Invalid push base SHA: ${BEFORE_SHA}`,
	);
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
	const packages = JSON.parse(
		execFileSync("pnpm", ["-r", "list", "--depth", "-1", "--json"], {
			encoding: "utf8",
		}),
	);
	execFileSync("pnpm", ["-r", "--if-present", "run", "build"], {
		stdio: "inherit",
	});
	const records = [];
	for (const { path } of packages) {
		const file = relative(process.cwd(), join(path, "package.json"));
		if (!changes.has(file)) continue;
		const {
			name,
			version,
			private: isPrivate,
		} = JSON.parse(git("show", `${GITHUB_SHA}:${file}`));
		if (isPrivate) continue;
		const oldFile = changes.get(file);
		if (oldFile) {
			const before = JSON.parse(git("show", `${BEFORE_SHA}:${oldFile}`));
			if (!before.private && before.name === name && before.version === version)
				continue;
		}
		const record = archiveRecord(name, version);
		mkdirSync(RELEASE_DIR, { recursive: true });
		const archive = join(RELEASE_DIR, record.filename);
		execFileSync("pnpm", ["pack", "--out", archive], {
			cwd: path,
			stdio: "inherit",
		});
		const packed = JSON.parse(
			execFileSync("tar", ["-xOf", archive, "package/package.json"], {
				encoding: "utf8",
			}),
		);
		requireThat(
			packed.name === name && packed.version === version,
			`${archive} has the wrong identity`,
		);
		records.push({ ...record, sha256: hash("sha256", readFileSync(archive)) });
	}
	if (records.length)
		writeFileSync(
			manifestPath,
			JSON.stringify({ commit: GITHUB_SHA, records }),
		);
	appendFileSync(GITHUB_OUTPUT, `has-packages=${records.length > 0}\n`);
}

function github(args, { missing = false, list = false } = {}) {
	const result = spawnSync("gh", ["api", ...args], {
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	});
	if (result.error) throw result.error;
	if (missing && result.status === 1 && result.stderr.includes("(HTTP 404)"))
		return null;
	requireThat(
		result.status === 0,
		`GitHub API ${args[0]} failed: ${result.stderr.trim()}`,
	);
	const output = result.stdout.trim();
	return list
		? output.split("\n").filter(Boolean).map(JSON.parse)
		: output
			? JSON.parse(output)
			: null;
}

function verifyTag(repo, tag, { draft = false } = {}) {
	const ref = github([`${repo}/git/ref/tags/${encodeURIComponent(tag)}`], {
		missing: draft,
	});
	if (!ref && draft) return;
	let object = ref.object;
	while (object.type === "tag")
		object = github([`${repo}/git/tags/${object.sha}`]).object;
	requireThat(
		ref.ref === `refs/tags/${tag}` &&
			object.type === "commit" &&
			object.sha === GITHUB_SHA,
		`Tag ${tag} must point to ${GITHUB_SHA}, found ${object.sha}`,
	);
}

function verifyAsset(asset, filename, sha256) {
	requireThat(
		asset?.name === filename &&
			asset.state === "uploaded" &&
			asset.digest === `sha256:${sha256}`,
		`Asset ${filename} must have digest sha256:${sha256}, found ${asset?.digest ?? "none"}`,
	);
}

function publishRecord(repo, releases, { name, version, filename, sha256 }) {
	const tag = `${name}-v${version}`;
	const marker = `<!-- mtmh package publisher ${GITHUB_SHA} -->`;
	const matches = releases.filter((release) => release.tag_name === tag);
	requireThat(matches.length <= 1, `Multiple releases use tag ${tag}`);
	let release = matches[0];
	if (!release) {
		verifyTag(repo, tag, { draft: true });
		release = github([
			`${repo}/releases`,
			"--method",
			"POST",
			"-f",
			`tag_name=${tag}`,
			"-f",
			`name=${tag}`,
			"-f",
			`target_commitish=${GITHUB_SHA}`,
			"-f",
			`body=${marker}`,
			"-F",
			"draft=true",
		]);
	}
	requireThat(
		release.name === tag && release.tag_name === tag,
		`Unexpected release identity for ${tag}`,
	);
	if (release.draft) {
		requireThat(
			release.body === marker,
			`Draft ${tag} is not owned by the publisher for ${GITHUB_SHA}`,
		);
		verifyTag(repo, tag, { draft: true });
		requireThat(
			release.assets.length <= 1 &&
				release.assets.every((asset) => asset.name === filename),
			`Draft ${tag} contains unexpected assets`,
		);
		let [asset] = release.assets;
		if (asset?.state === "starter" && asset.size === 0) {
			github([`${repo}/releases/assets/${asset.id}`, "--method", "DELETE"]);
			asset = undefined;
		}
		if (!asset) {
			const upload = new URL(release.upload_url.replace(/\{.*$/, ""));
			requireThat(
				upload.origin === "https://uploads.github.com" &&
					upload.pathname === `/${repo}/releases/${release.id}/assets`,
				`Unexpected upload URL for ${tag}`,
			);
			upload.searchParams.set("name", filename);
			asset = github([
				upload.href,
				"--method",
				"POST",
				"-H",
				"Content-Type: application/gzip",
				"--input",
				join(RELEASE_DIR, filename),
			]);
		}
		verifyAsset(asset, filename, sha256);
		verifyTag(repo, tag, { draft: true });
		release = github([
			`${repo}/releases/${release.id}`,
			"--method",
			"PATCH",
			"-F",
			"draft=false",
			"-f",
			`target_commitish=${GITHUB_SHA}`,
		]);
	}
	requireThat(
		!release.draft && release.immutable === true,
		`Release ${tag} must be published and immutable`,
	);
	verifyTag(repo, tag);
	verifyAsset(
		release.assets.find((asset) => asset.name === filename),
		filename,
		sha256,
	);
	console.log(`Verified ${tag} at ${GITHUB_SHA} with sha256:${sha256}`);
	return tag;
}

function publish() {
	const { commit, records } = JSON.parse(readFileSync(manifestPath, "utf8"));
	requireThat(
		commit === GITHUB_SHA && records.length > 0,
		`No package records for ${GITHUB_SHA}`,
	);
	const names = new Set();
	for (const { name, version, filename, sha256 } of records) {
		requireThat(
			!names.has(name) && filename === archiveRecord(name, version).filename,
			`Invalid or duplicate record for ${name}`,
		);
		names.add(name);
		requireThat(
			hash("sha256", readFileSync(join(RELEASE_DIR, filename))) === sha256,
			`Digest mismatch for ${filename}`,
		);
	}
	const repo = `repos/${GITHUB_REPOSITORY}`;
	const releases = github(
		[`${repo}/releases?per_page=100`, "--paginate", "--jq", ".[] | @json"],
		{ list: true },
	);
	const tags = records.map((record) => publishRecord(repo, releases, record));
	appendFileSync(GITHUB_OUTPUT, `tags=${JSON.stringify(tags)}\n`);
}

requireThat(
	shaPattern.test(GITHUB_SHA) && git("rev-parse", "HEAD").trim() === GITHUB_SHA,
	`Expected checkout at ${GITHUB_SHA}`,
);
switch (process.argv[2]) {
	case "pack":
		pack();
		break;
	case "publish":
		publish();
		break;
	default:
		throw new Error("Expected pack or publish");
}
