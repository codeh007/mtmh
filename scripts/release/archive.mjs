import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { appendFileSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const registry = "https://registry.npmjs.org/";
export const tag = "latest";

export const reservation = {
	version: "0.0.0-stage.0",
	description:
		"Name reservation for npm trusted publishing. Do not approve or install.",
};

export function isFirstPublish({ versions }) {
	return Object.entries(versions).every(
		([version, pkg]) =>
			(version === "0.0.0-stage" && pkg.stub === true) ||
			(version === reservation.version &&
				pkg.description === reservation.description),
	);
}

export async function lookup(name) {
	const response = await fetch(registry + name.replace("/", "%2f"), {
		redirect: "error",
		signal: AbortSignal.timeout(30_000),
	});
	if (response.status === 404) return null;
	assert(response.ok, `npm lookup for ${name} returned ${response.status}`);
	const pkg = await response.json();
	assert(
		pkg.name === name &&
			pkg.versions &&
			Object.keys(pkg.versions).length &&
			pkg["dist-tags"],
		`Invalid registry entry for ${name}`,
	);
	return pkg;
}

export function report(message) {
	console.log(message);
	if (process.env.GITHUB_STEP_SUMMARY)
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n\n`);
}

export function readArchive(directory, file) {
	assert.match(file, /^[a-z0-9][a-zA-Z0-9_.-]*\.tgz$/);
	const path = join(directory, file);
	assert(lstatSync(path).isFile(), `Expected a regular archive: ${file}`);
	const tarball = readFileSync(path);
	const integrity = `sha512-${hash("sha512", tarball, "base64")}`;
	return { path, tarball, integrity };
}

export function checkPlugin(pkg, { name, version }) {
	assert.match(name, /^@mtmh\/[a-z0-9][a-z0-9_.-]*$/);
	assert.match(
		version,
		/^\d+\.\d+\.\d+$/,
		`Expected a stable version for ${name}`,
	);
	assert(
		pkg?.name === name &&
			pkg.version === version &&
			!pkg.private &&
			pkg.publishConfig?.access === "public",
		`Expected a public archive for ${name}@${version}`,
	);
	const patch = pkg.dsh?.bundle?.patch;
	const files = Array.isArray(patch) ? patch : [patch];
	assert(
		files.length &&
			files.every((file) => typeof file === "string" && file.trim()),
		`${name}@${version} must declare dsh.bundle.patch`,
	);
	for (const [key, value] of Object.entries(pkg.publishConfig)) {
		const conflict = `Conflicting publishConfig.${key} for ${name}`;
		assert(["access", "registry", "tag"].includes(key), conflict);
		if (key === "registry")
			assert.equal(new URL(value).href, registry, conflict);
		if (key === "tag") assert.equal(value, tag, conflict);
	}
	return files;
}
