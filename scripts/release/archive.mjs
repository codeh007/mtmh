import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function readArchive(directory, file) {
	assert.match(file, /^[a-z0-9][a-zA-Z0-9_.-]*\.tgz$/);
	const path = join(directory, file);
	assert(lstatSync(path).isFile(), `Expected a regular archive: ${file}`);
	const tarball = readFileSync(path);
	const integrity = `sha512-${hash("sha512", tarball, "base64")}`;
	return { path, tarball, integrity };
}

export function publicationTarget(pkg, { name, version }) {
	assert.match(name, /^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*$/);
	assert.match(version, /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/);
	assert(
		pkg.name === name && pkg.version === version && !pkg.private,
		`Expected a public archive for ${name}@${version}`,
	);
	const registry = "https://registry.npmjs.org/";
	const prerelease = version.split("-", 2)[1]?.split(".", 1)[0];
	const tag =
		prerelease === "alpha" || prerelease === "canary"
			? prerelease
			: prerelease
				? "next"
				: "latest";
	for (const [key, value] of Object.entries(pkg.publishConfig ?? {})) {
		const conflict = `Conflicting publishConfig.${key} for ${name}`;
		if (/(^|:)registry$/i.test(key))
			assert.equal(new URL(value).href, registry, conflict);
		if (key === "tag") assert.equal(value, tag, conflict);
	}
	return { registry, tag };
}
