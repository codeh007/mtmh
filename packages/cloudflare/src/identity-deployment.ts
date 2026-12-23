#!/usr/bin/env node
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	chmod,
	cp,
	mkdtempDisposable,
	readFile,
	writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import {
	type IdentityBatch,
	prepareIdentity,
	validEmail,
	validPassword,
} from "./identity-bootstrap.ts";

export { seedInitialAdmin } from "./identity-bootstrap.ts";

const exec = promisify(execFile);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const id = /^[0-9a-f]{32}$/;
const workerName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const output = ".cloudflare/output";

class DeploymentError extends Error {}

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new DeploymentError(message);
}

interface Entry {
	name?: string;
	config?: unknown;
}

function identityEntries(rows: Entry[]): Entry[] {
	return rows.flatMap((row) =>
		row.name === "mtmh-cloudflare/identity"
			? [row]
			: Array.isArray(row.config)
				? identityEntries(row.config)
				: [],
	);
}

interface Worker {
	id: string;
	name: string;
	subdomain: { enabled?: boolean; url?: string };
	references?: Record<string, unknown[]>;
	version: string;
}

type EnvBinding = { type?: string; database_id?: string; text?: string };

type D1 = { name: string; uuid: string };

function noReferences({ references }: Worker) {
	return [
		"workers",
		"domains",
		"dispatch_namespace_outbounds",
		"durable_objects",
		"queues",
	].every((kind) => {
		const refs = references?.[kind];
		return Array.isArray(refs) && refs.length === 0;
	});
}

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
		method = "GET",
		body?: unknown,
	): Promise<T> {
		const response = await fetch(
			`https://api.cloudflare.com/client/v4/accounts/${account}${path}`,
			{
				method,
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
		if (
			label === "Worker lookup" &&
			response.status === 404 &&
			data?.errors?.some(({ code }) => code === 10007)
		)
			return undefined as T;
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
		values: { worker, "replace-incumbent": incumbent, "dry-run": dry },
	} = parseArgs({
		options: {
			worker: { type: "string" },
			"replace-incumbent": { type: "string" },
			"dry-run": { type: "boolean" },
		},
	});
	check(
		worker && workerName.test(worker),
		"Specify the exact Worker name with --worker.",
	);
	check(
		incumbent === undefined || (!dry && uuid.test(incumbent)),
		"Replacement requires the documented incumbent version UUID.",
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
					: "Cloudflare upload failed. If the incumbent was deleted, recover with a normal deploy.",
			);
		});
	if (dry) {
		await runCf(cwd, env, true);
		console.log("Cloudflare deploy dry-run passed.");
		return;
	}

	const {
		CLOUDFLARE_ACCOUNT_ID: account,
		CLOUDFLARE_API_TOKEN: token,
		MTMHARNESS_ADMIN_PASSWORD: password,
	} = process.env;
	check(
		account && id.test(account) && token,
		"Set the Cloudflare account ID and API token in GitHub Actions.",
	);
	check(
		!incumbent || validPassword(password),
		"The initial administrator password must be 12–128 characters.",
	);
	await using temp = await mkdtempDisposable(
		join(tmpdir(), "mtmharness-deploy-"),
	);
	const isolated = { ...env, HOME: temp.path, XDG_CONFIG_HOME: temp.path };
	await currentMain(isolated);

	const entries = identityEntries(
		JSON.parse(
			await readFile(join(cwd, ".cloudflare/mtmharness-site.json"), "utf8"),
		),
	);
	const site = entries[0]?.config as
		| {
				publicOrigin?: string;
				initialAdminEmail?: string;
				sessionSecretBinding?: string;
		  }
		| undefined;
	check(
		entries.length === 1 && site && validEmail(site.initialAdminEmail),
		"Select one identity plugin with a valid initialAdminEmail.",
	);
	const { initialAdminEmail: email, sessionSecretBinding: binding } = site;
	check(
		binding &&
			/^[A-Z][A-Z0-9_]{0,63}$/.test(binding) &&
			binding !== "IDENTITY_DB",
		"Select a distinct sessionSecretBinding in the identity configuration.",
	);
	const cf = cloudflare(account, token);
	const { subdomain } = await cf<{ subdomain: string }>(
		"/workers/subdomain",
		"account subdomain lookup",
	);
	const origin = `https://${worker}.${subdomain}.workers.dev`;
	check(
		workerName.test(subdomain) && site.publicOrigin === origin,
		"The account does not own the configured Worker origin.",
	);

	async function activeWorker(): Promise<Worker | undefined> {
		const target = await cf<Omit<Worker, "version"> | undefined>(
			`/workers/workers/${worker}`,
			"Worker lookup",
		);
		if (!target) return;
		check(
			target.name === worker &&
				id.test(target.id) &&
				target.subdomain?.url === origin,
			"Cloudflare returned the wrong Worker or origin.",
		);
		const { deployments } = await cf<{
			deployments: { versions: { version_id: string; percentage: number }[] }[];
		}>(`/workers/scripts/${worker}/deployments`, "active rollout");
		const versions = deployments[0]?.versions;
		check(
			versions?.length === 1 &&
				versions[0].percentage === 100 &&
				uuid.test(versions[0].version_id),
			"Expected one Worker version serving all traffic.",
		);
		return { ...target, version: versions[0].version_id };
	}
	const workerBindings = async ({ id, version }: Worker) =>
		(
			await cf<{ env: Record<string, EnvBinding> }>(
				`/workers/workers/${id}/versions/${version}`,
				"active Worker bindings",
			)
		).env;
	const target = await activeWorker();
	const active = target && (await workerBindings(target));
	if (incumbent) {
		check(
			target?.version === incumbent &&
				target.subdomain.enabled &&
				active &&
				!Object.hasOwn(active, "IDENTITY_DB") &&
				noReferences(target),
			"Replacement is limited to the documented incumbent with no external references. If already replaced, dispatch normally.",
		);
	} else {
		check(
			!target || active?.IDENTITY_DB?.type === "d1",
			"The incumbent must be explicitly replaced, not updated.",
		);
	}

	const name = `${worker}-identity`;
	const matches = (
		await cf<D1[]>(`/d1/database?name=${name}`, "identity database lookup")
	).filter((db) => db.name === name);
	check(matches.length <= 1, "Ambiguous identity database name.");
	const db =
		matches[0] ??
		(incumbent &&
			(await cf<D1>("/d1/database", "identity database creation", "POST", {
				name,
			})));
	check(
		db && db.name === name && uuid.test(db.uuid),
		"The exact identity database was not found; only the initial cut may create it.",
	);
	const signingKey =
		active && !incumbent
			? active[binding]?.text
			: randomBytes(32).toString("hex");
	check(
		!target ||
			incumbent ||
			(active?.IDENTITY_DB?.database_id === db.uuid &&
				active[binding]?.type === "plain_text"),
		"Refusing to change the active Worker’s identity database or signer binding.",
	);
	check(
		signingKey && /^[0-9a-f]{64}$/.test(signingKey),
		"The active Worker did not return the provisioned signing key; refusing to rotate it implicitly.",
	);

	await cp(join(cwd, output), join(temp.path, output), { recursive: true });
	const staged = join(
		temp.path,
		output,
		"v1/workers/default/worker.config.json",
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
	await chmod(staged, 0o600);
	await writeFile(
		staged,
		JSON.stringify({
			...config,
			env: {
				...config.env,
				IDENTITY_DB: { type: "d1", id: db.uuid },
				[binding]: { type: "text", value: signingKey },
			},
		}),
	);
	await runCf(temp.path, { ...isolated, CLOUDFLARE_ACCOUNT_ID: account }, true);

	const batch: IdentityBatch = async (batch) => {
		const results = await cf<
			{ success?: boolean; results: Record<string, unknown>[] }[]
		>(`/d1/database/${db.uuid}/query`, "D1 identity query", "POST", { batch });
		check(
			Array.isArray(results) &&
				results.length === batch.length &&
				results.every((row) => row.success && Array.isArray(row.results)),
			"D1 did not execute the complete identity batch.",
		);
		return results;
	};
	const problem = await prepareIdentity(
		batch,
		incumbent && validPassword(password) ? { email, password } : undefined,
	);
	check(!problem, problem ?? "Identity was not ready.");
	await currentMain(isolated);
	const current = await activeWorker();
	check(
		current?.id === target?.id && current?.version === target?.version,
		"The Worker changed during preparation; no delete or upload was attempted.",
	);
	if (incumbent && current) {
		check(
			current.subdomain.enabled && noReferences(current),
			"The incumbent routing or external references changed during preparation.",
		);
		await cf(`/workers/workers/${current.id}`, "incumbent deletion", "DELETE");
		console.log(
			"Deleted only the verified incumbent Worker and its workspace data.",
		);
	}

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
	const live = await activeWorker();
	check(
		version &&
			live?.version === version &&
			live.subdomain.enabled &&
			(incumbent ? live.id !== target?.id : !target || live.id === target.id),
		"Cloudflare did not confirm the newly deployed Worker version.",
	);
	const deployed = await workerBindings(live);
	check(
		deployed?.IDENTITY_DB?.type === "d1" &&
			deployed.IDENTITY_DB.database_id === db.uuid &&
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
