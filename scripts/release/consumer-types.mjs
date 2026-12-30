import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const release = resolve(process.env.RELEASE_DIR ?? ".tmp/npm");
const packages = new Map([
	["@mtmh/attachments", "packages/attachments"],
	["@mtmh/auth", "packages/auth"],
	["@mtmh/docs", "packages/docs"],
	["@mtmh/gh-runner", "packages/gh-runner"],
	["@mtmh/plugin-index", "packages/plugin-index"],
	["@mtmh/profile-export", "packages/profile-export"],
	["@mtmh/tool-propose-preset", "packages/tool-propose-preset"],
	["@mtmh/tunnel", "packages/tunnel"],
]);
const records = JSON.parse(readFileSync(join(release, "checked.json"), "utf8"));
const consumer = mkdtempSync(join(tmpdir(), "mtmh-type-consumer-"));

try {
	for (const [name, directory] of packages) {
		const record = records.find((item) => item.name === name);
		assert(record, `Missing checked archive for ${name}`);
		const installed = join(consumer, "node_modules", name);
		mkdirSync(installed, { recursive: true });
		execFileSync("tar", [
			"-xzf",
			join(release, record.file),
			"-C",
			installed,
			"--strip-components=1",
		]);
		symlinkSync(
			join(root, directory, "node_modules"),
			join(installed, "node_modules"),
			"dir",
		);
	}

	writeFileSync(
		join(consumer, "index.mts"),
		`import type * as Attachments from "@mtmh/attachments";
import type * as AttachmentClient from "@mtmh/attachments/client";
import type * as Auth from "@mtmh/auth";
import type * as AuthClient from "@mtmh/auth/client";
import { route } from "@mtmh/docs";
import type * as DocsClient from "@mtmh/docs/client";
import Runners from "@mtmh/gh-runner";
import type * as RunnerClient from "@mtmh/gh-runner/client";
import { TYPERT } from "@mtmh/gh-runner/typert";
import type * as IndexHost from "@mtmh/plugin-index";
import type * as IndexClient from "@mtmh/plugin-index/client";
import type * as ProfileHost from "@mtmh/profile-export";
import type * as ProfileClient from "@mtmh/profile-export/client";
import { apply } from "@mtmh/tool-propose-preset";
import type * as Tunnel from "@mtmh/tunnel";
import type * as TunnelClient from "@mtmh/tunnel/client";

const routePath: string = route.path;
const check: (repository: string, signal: AbortSignal) => Promise<string> =
	Runners.prototype.check;
const names: string[] = [...Runners.inject, TYPERT.package];
type AttachmentArgs = Parameters<typeof Attachments.apply>;
type AttachmentClientArgs = Parameters<typeof AttachmentClient.apply>;
type AuthArgs = Parameters<typeof Auth.apply>;
type AuthClientArgs = Parameters<typeof AuthClient.apply>;
type DocsClientArgs = Parameters<typeof DocsClient.apply>;
type RunnerClientArgs = Parameters<typeof RunnerClient.apply>;
type IndexHostArgs = Parameters<typeof IndexHost.apply>;
type IndexClientArgs = Parameters<typeof IndexClient.apply>;
type ProfileHostArgs = Parameters<typeof ProfileHost.apply>;
type ProfileClientArgs = Parameters<typeof ProfileClient.apply>;
type PresetArgs = Parameters<typeof apply>;
type TunnelArgs = Parameters<typeof Tunnel.apply>;
type TunnelClientArgs = Parameters<typeof TunnelClient.apply>;
type RunnerSnapshot = Awaited<ReturnType<Runners["save"]>>;
function describe(snapshot: RunnerSnapshot) {
	return snapshot.config.repository + " @ " + snapshot.revision.toFixed();
}
void [routePath, check, names, describe];
`,
	);
	writeFileSync(
		join(consumer, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				target: "ES2022",
				lib: ["ESNext", "DOM", "DOM.Iterable"],
				module: "NodeNext",
				moduleResolution: "NodeNext",
				strict: true,
				noEmit: true,
			},
			files: ["index.mts"],
		}),
	);
	const compilerVersion = process.env.TSC_VERSION;
	execFileSync(
		"pnpm",
		compilerVersion
			? [
					"dlx",
					"--package",
					`typescript@${compilerVersion}`,
					"tsc",
					"--project",
					join(consumer, "tsconfig.json"),
				]
			: ["exec", "tsc", "--project", join(consumer, "tsconfig.json")],
		{ cwd: root, stdio: "inherit" },
	);
	console.log(
		"Packed plugin declarations pass a strict NodeNext consumer check",
	);
} finally {
	rmSync(consumer, { recursive: true, force: true });
}
