#!/usr/bin/env node
import { execFile } from "node:child_process";
import {
	chmod,
	cp,
	lstat,
	mkdtempDisposable,
	readFile,
	writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { readWorkerManifest } from "./manifest.ts";

const exec = promisify(execFile);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const id = /^[0-9a-f]{32}$/;
const workerName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const output = ".cloudflare/output";

class DeploymentError extends Error {}

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new DeploymentError(message);
}

type EnvBinding = {
	type?: string;
	database_id?: string;
	text?: string;
};

async function currentMain(env: NodeJS.ProcessEnv) {
	const {
		GITHUB_ACTIONS,
		GITHUB_EVENT_NAME,
		GITHUB_REF,
		GITHUB_SHA: sha,
		GITHUB_REPOSITORY: repo,
		GH_TOKEN,
	} = process.env;
	check(
		GITHUB_ACTIONS === "true" &&
			GITHUB_EVENT_NAME === "workflow_dispatch" &&
			GITHUB_REF === "refs/heads/main" &&
			sha &&
			/^[0-9a-f]{40}$/.test(sha) &&
			repo &&
			/^[\w.-]+\/[\w.-]+$/.test(repo) &&
			GH_TOKEN,
		"Deploy from a GitHub Actions dispatch on main.",
	);
	const { stdout: head } = await exec("git", ["rev-parse", "HEAD"], { env });
	const { stdout: main } = await exec(
		"gh",
		[
			"api",
			"--hostname",
			"github.com",
			`repos/${repo}/git/ref/heads/main`,
			"--jq",
			".object.sha",
		],
		{ env: { ...env, GH_TOKEN } },
	);
	check(
		head.trim() === sha && main.trim() === sha,
		"Main moved; dispatch again from the current commit.",
	);
}

function cloudflare(account: string, token: string) {
	return async function request<T>(
		path: string,
		label: string,
		body?: { sql: string },
	): Promise<T> {
		const response = await fetch(
			`https://api.cloudflare.com/client/v4/accounts/${account}${path}`,
			{
				...(body && { method: "POST", body: JSON.stringify(body) }),
				redirect: "error",
				signal: AbortSignal.timeout(30_000),
				headers: {
					authorization: `Bearer ${token}`,
					"content-type": "application/json",
				},
			},
		).catch(() => {
			throw new DeploymentError(`Cloudflare ${label} failed to respond.`);
		});
		const data = (await response.json().catch(() => undefined)) as
			| { success?: boolean; result?: T; errors?: { code?: number }[] }
			| undefined;
		const codes = data?.errors
			?.map(({ code }) => code)
			.filter(Number.isSafeInteger)
			.join(", ");
		check(
			response.ok && data?.success === true,
			`Cloudflare ${label} failed (HTTP ${response.status}${codes ? `, code ${codes}` : ""}).`,
		);
		return data.result as T;
	};
}

async function deploy() {
	const {
		values: { worker, "dry-run": dry },
	} = parseArgs({
		options: {
			worker: { type: "string" },
			"dry-run": { type: "boolean" },
		},
	});
	check(
		worker && workerName.test(worker),
		"Specify the exact Worker name with --worker.",
	);
	const cwd = process.cwd();
	const cfBin = join(
		dirname(
			createRequire(join(cwd, "package.json")).resolve("cf/package.json"),
		),
		"bin/cf",
	);
	const args = [
		cfBin,
		"deploy",
		"--prebuilt",
		"--no-provision",
		"--worker",
		worker,
	];
	const env = {
		PATH: process.env.PATH,
		CI: "true",
		CF_SEND_TELEMETRY: "false",
		NO_COLOR: "1",
	};
	const runCf = (directory: string, env: NodeJS.ProcessEnv, dryRun: boolean) =>
		exec(process.execPath, dryRun ? [...args, "--dry-run"] : args, {
			cwd: directory,
			env,
		}).catch(() => {
			throw new DeploymentError(
				dryRun
					? "Cloudflare rejected the prebuilt Worker in dry-run."
					: "Cloudflare upload failed.",
			);
		});
	if (dry) {
		await runCf(cwd, env, true);
		console.log("Cloudflare deploy dry-run passed.");
		return;
	}

	const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } =
		process.env;
	check(
		account && id.test(account) && token,
		"Set the Cloudflare account ID and API token in GitHub Actions.",
	);
	await using temp = await mkdtempDisposable(
		join(tmpdir(), "mtmharness-deploy-"),
	);
	const isolated = { ...env, HOME: temp.path, XDG_CONFIG_HOME: temp.path };
	await currentMain(isolated);

	const { identity: site } = await readWorkerManifest(
		join(cwd, "cordis.patch.yml"),
	);
	check(site, "Select an ingress identity plugin.");
	const { sessionSecretBinding: binding } = site;
	check(
		typeof binding === "string" &&
			/^[A-Z][A-Z0-9_]{0,63}$/.test(binding) &&
			binding !== "IDENTITY_DB",
		"Select a distinct sessionSecretBinding in the identity configuration.",
	);
	await cp(join(cwd, output), join(temp.path, output), { recursive: true });
	await runCf(temp.path, isolated, true);
	const staged = join(
		temp.path,
		output,
		"v1/workers/default/worker.config.json",
	);
	check(
		(await lstat(staged)).isFile(),
		"Expected a regular prebuilt Worker configuration.",
	);
	const config = JSON.parse(await readFile(staged, "utf8")) as {
		name: string;
		workersDev?: boolean;
		previewUrls?: boolean;
		env?: Record<string, unknown>;
	};
	check(
		config.name === worker &&
			config.workersDev === true &&
			config.previewUrls === false &&
			config.env &&
			!Object.hasOwn(config.env, "IDENTITY_DB") &&
			!Object.hasOwn(config.env, binding),
		"Unexpected production build target, routing or identity bindings.",
	);
	const cf = cloudflare(account, token);
	const { subdomain } = await cf<{ subdomain: string }>(
		"/workers/subdomain",
		"account subdomain lookup",
	);
	const origin = `https://${worker}.${subdomain}.workers.dev`;
	check(
		typeof subdomain === "string" &&
			workerName.test(subdomain) &&
			site.publicOrigin === origin,
		"The account does not own the configured Worker origin.",
	);

	async function activeWorker() {
		const target = await cf<{
			id: string;
			name: string;
			subdomain: {
				enabled?: boolean;
				previews_enabled?: boolean;
				url?: string;
			};
		}>(`/workers/workers/${worker}`, "Worker lookup");
		check(
			target?.name === worker &&
				typeof target.id === "string" &&
				id.test(target.id) &&
				target.subdomain?.url === origin &&
				target.subdomain.enabled === true,
			"Cloudflare returned the wrong Worker or origin.",
		);
		const { deployments } = await cf<{
			deployments: { versions: { version_id: string; percentage: number }[] }[];
		}>(`/workers/scripts/${worker}/deployments`, "active rollout");
		const versions = deployments[0]?.versions;
		check(
			versions?.length === 1 &&
				versions[0].percentage === 100 &&
				typeof versions[0].version_id === "string" &&
				uuid.test(versions[0].version_id),
			"Expected one Worker version serving all traffic.",
		);
		return { ...target, version: versions[0].version_id };
	}
	const workerBindings = async ({
		id,
		version,
	}: {
		id: string;
		version: string;
	}) =>
		(
			await cf<{ env: Record<string, EnvBinding> }>(
				`/workers/workers/${id}/versions/${version}`,
				"active Worker bindings",
			)
		).env;
	const target = await activeWorker();
	const active = await workerBindings(target);
	const databaseId = active?.IDENTITY_DB?.database_id;
	check(
		active?.IDENTITY_DB?.type === "d1" &&
			typeof databaseId === "string" &&
			uuid.test(databaseId),
		"The active Worker has no valid identity database binding.",
	);
	const signingKey = active[binding]?.text;
	check(
		active[binding]?.type === "plain_text" &&
			typeof signingKey === "string" &&
			/^[0-9a-f]{64}$/.test(signingKey),
		"The active Worker has no valid signing key binding.",
	);
	const db = await cf<{ name: string; uuid: string }>(
		`/d1/database/${databaseId}`,
		"bound identity database lookup",
	);
	check(
		db?.name === `${worker}-identity` && db.uuid === databaseId,
		"The bound identity database does not match the Worker.",
	);

	await chmod(staged, 0o600);
	await writeFile(
		staged,
		JSON.stringify({
			...config,
			env: {
				...config.env,
				IDENTITY_DB: { type: "d1", id: databaseId },
				[binding]: { type: "text", value: signingKey },
			},
		}),
	);
	await runCf(temp.path, { ...isolated, CLOUDFLARE_ACCOUNT_ID: account }, true);

	const readiness = await cf<
		{ success: boolean; results: { admin: number }[] }[]
	>(`/d1/database/${databaseId}/query`, "D1 identity query", {
		sql: `SELECT EXISTS (SELECT 1 FROM user JOIN account ON account.userId = user.id AND account.accountId = user.id
				WHERE user.role = 'admin' AND user.banned = 0 AND account.providerId = 'credential' AND account.password IS NOT NULL) AS admin,
			EXISTS (SELECT 1 FROM session), EXISTS (SELECT 1 FROM verification), EXISTS (SELECT 1 FROM rateLimit)`,
	});
	check(
		Array.isArray(readiness) &&
			readiness.length === 1 &&
			readiness[0]?.success === true &&
			Array.isArray(readiness[0].results) &&
			readiness[0].results[0]?.admin === 1,
		"The identity database is not initialized or has no enabled administrator.",
	);
	await currentMain(isolated);
	const current = await activeWorker();
	check(
		current.id === target.id && current.version === target.version,
		"The Worker changed during preparation; no upload was attempted.",
	);

	const { stderr } = await runCf(
		temp.path,
		{
			...isolated,
			CLOUDFLARE_ACCOUNT_ID: account,
			CLOUDFLARE_API_TOKEN: token,
		},
		false,
	);
	const version = /Current Version ID:\s+([0-9a-f-]{36})[\t ]*$/m.exec(
		stderr,
	)?.[1];
	let live = await activeWorker();
	for (
		let attempt = 0;
		version && live.version !== version && attempt < 10;
		attempt++
	) {
		await delay(2_000);
		live = await activeWorker();
	}
	check(
		live.version === version &&
			live.id === target.id &&
			live.subdomain.previews_enabled === false,
		"Cloudflare did not confirm the newly deployed Worker version.",
	);
	const deployed = await workerBindings(live);
	check(
		deployed?.IDENTITY_DB?.type === "d1" &&
			deployed.IDENTITY_DB.database_id === databaseId &&
			deployed[binding]?.type === "plain_text" &&
			deployed[binding].text === signingKey,
		"The active Worker does not have the prepared identity bindings.",
	);
	await verifySite(origin);
	console.log(`Deployed ${origin}/harness (${version}).`);
}

async function verifySite(origin: string) {
	const status = async (path: string) => {
		const response = await fetch(`${origin}${path}`, {
			method: "HEAD",
			redirect: "manual",
			signal: AbortSignal.timeout(10_000),
		}).catch(() => undefined);
		return [response?.status, response?.headers.get("location")] as const;
	};
	for (let attempt = 0; attempt < 12; ++attempt) {
		const [[login], [harness, location], [setup]] = await Promise.all([
			status("/login"),
			status("/harness"),
			status("/setup"),
		]);
		if (
			login === 200 &&
			harness === 303 &&
			location === "/login" &&
			setup === 404
		)
			return;
		if (attempt < 11) await delay(5_000);
	}
	throw new DeploymentError(
		"Public readiness failed: expected /login 200, /harness 303 to /login, and /setup 404.",
	);
}

if (import.meta.main) {
	try {
		await deploy();
	} catch (error) {
		console.error(
			error instanceof DeploymentError
				? error.message
				: "Deployment stopped; inspect the workflow prerequisites and Cloudflare state.",
		);
		process.exitCode = 1;
	}
}
