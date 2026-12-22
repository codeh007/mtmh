import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

export function publicVersions(cwd) {
	const args = ["-r", "list", "--depth=-1", "--json"];
	const projects = execFileSync("pnpm", args, { cwd });
	const versions = new Map();
	for (const pkg of JSON.parse(projects)) {
		if (pkg.private) continue;
		assert(pkg.name && pkg.version, `Missing name or version in ${pkg.path}`);
		assert(!versions.has(pkg.name), `Duplicate package: ${pkg.name}`);
		versions.set(pkg.name, pkg.version);
	}
	return versions;
}
