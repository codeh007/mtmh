import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempDisposableSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, matchesGlob, normalize, resolve } from "node:path";
import { publint } from "publint";
import { formatMessage } from "publint/utils";
import { publicationTarget, readArchive } from "./archive.mjs";

const directory = resolve(process.env.RELEASE_DIR ?? ".tmp/npm");
const projects = execFileSync("pnpm", ["-r", "list", "--depth=-1", "--json"]);
const packages = new Map();
for (const pkg of JSON.parse(projects)) {
	if (pkg.private) continue;
	assert(pkg.name && pkg.version, `Missing name or version in ${pkg.path}`);
	assert(!packages.has(pkg.name), `Duplicate package: ${pkg.name}`);
	packages.set(pkg.name, pkg);
}
const checked = [];
mkdirSync(directory, { recursive: true });

function exportTargets(value) {
	return typeof value === "string"
		? [value]
		: Object.values(value ?? {}).filter((target) => typeof target === "string");
}

function checkFiles(pkg, files) {
	const published = files.map(({ path }) => normalize(path));
	for (const [name, value] of Object.entries(pkg.exports ?? {})) {
		for (const target of exportTargets(value)) {
			const pattern = normalize(target);
			assert(
				published.some((path) => matchesGlob(path, pattern)),
				`${pkg.name} export ${name} is missing ${target}`,
			);
		}
	}
	if (!pkg.dsh?.bundle) return;
	assert(pkg.exports?.["."]?.types, `${pkg.name} is missing root types`);
	if (pkg.dsh.client?.platform === "web") {
		assert(
			pkg.exports["./client"]?.types,
			`${pkg.name} is missing ./client types`,
		);
	}
	for (const patch of [pkg.dsh.bundle.patch].flat()) {
		assert(
			published.includes(normalize(patch)),
			`${pkg.name} is missing ${patch}`,
		);
	}
	const list = join(pkg.repository.directory, "screenshots.json");
	const screenshots = JSON.parse(readFileSync(list, "utf8"));
	assert(
		Array.isArray(screenshots) &&
			screenshots.length > 0 &&
			screenshots.length <= 8,
		`Expected 1–8 screenshots in ${list}`,
	);
	for (const image of screenshots) {
		assert(
			published.includes(image),
			`${pkg.name} is missing ${image} from ${list}`,
		);
	}
}

function typeProject(root, pkg, archive, source) {
	const imports = Object.entries(pkg.exports ?? {})
		.filter(([, target]) => target?.types)
		.map(
			([key]) =>
				`import type {} from ${JSON.stringify(pkg.name + key.slice(1))};`,
		);
	if (!imports.length) return;
	const consumer = join(root, pkg.name);
	const installed = join(consumer, "node_modules", pkg.name);
	mkdirSync(installed, { recursive: true });
	execFileSync("tar", [
		"-xzf",
		archive,
		"-C",
		installed,
		"--strip-components=1",
	]);
	symlinkSync(
		join(source, "node_modules"),
		join(installed, "node_modules"),
		"dir",
	);
	writeFileSync(join(consumer, "index.mts"), imports.join("\n"));
	writeFileSync(
		join(consumer, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				target: "ES2022",
				lib: ["ESNext", "DOM", "DOM.Iterable"],
				module: "NodeNext",
				strict: true,
				noEmit: true,
			},
			files: ["index.mts"],
		}),
	);
	return consumer;
}

if (packages.size) {
	using consumers = mkdtempDisposableSync(
		join(tmpdir(), "mtmh-type-consumer-"),
	);
	const typeProjects = [];
	const output = execFileSync(
		"pnpm",
		[
			"-r",
			...packages.keys().map((name) => `--filter=${name}`),
			"pack",
			"--config.ignore-scripts=true",
			"--pack-destination",
			directory,
			"--json",
		],
		{ maxBuffer: 16 * 1024 * 1024 },
	);
	for (const record of [JSON.parse(output)].flat()) {
		const { name, version, filename, files } = record;
		const workspace = packages.get(name);
		assert(
			workspace && workspace.version === version,
			`Unexpected archive: ${filename}`,
		);
		packages.delete(name);
		const file = basename(filename);
		const { path, tarball, integrity } = readArchive(directory, file);
		assert.equal(filename, path);
		console.log(`Checking ${file}`);
		const { pkg, messages } = await publint({
			pack: { tarball },
			strict: true,
		});
		const { tag } = publicationTarget(pkg, record);
		checkFiles(pkg, files);
		for (const message of messages) console.error(formatMessage(message, pkg));
		assert(
			!messages.some((message) => message.type === "error"),
			`Invalid package: ${name}`,
		);
		const project = typeProject(consumers.path, pkg, path, workspace.path);
		if (project) typeProjects.push(project);
		checked.push({
			name,
			version,
			file,
			integrity,
			tag,
			directory: workspace.path,
		});
	}
	assert.equal(packages.size, 0, `Missing packages: ${[...packages.keys()]}`);
	if (typeProjects.length) {
		const version = process.env.TSC_VERSION;
		const args = version
			? ["dlx", "--package", `typescript@${version}`]
			: ["exec"];
		execFileSync("pnpm", [...args, "tsc", "--build", ...typeProjects], {
			stdio: "inherit",
		});
	}
}
checked.sort((a, b) => a.name.localeCompare(b.name, "en"));
writeFileSync(join(directory, "checked.json"), JSON.stringify(checked));
