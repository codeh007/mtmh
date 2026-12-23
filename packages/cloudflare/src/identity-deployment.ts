#!/usr/bin/env node
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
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
import {
	type IdentityBatch,
	prepareIdentity,
	validEmail,
	validPassword,
} from "./identity-bootstrap.ts";
import { readWorkerManifest } from "./manifest.ts";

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

interface Worker {
	id: string;
	name: string;
	subdomain: { enabled?: boolean; previews_enabled?: boolean; url?: string };
	references?: Record<string, { worker_id?: string; namespace_id?: string }[]>;
	version: string;
}

type EnvBinding = {
	type?: string;
	database_id?: string;
	namespace_id?: string;
	class_name?: string;
	text?: string;
};

type D1 = { name: string; uuid: string };

function noExternalReferences(
	{ id: workerId, references }: Worker,
	workspace?: EnvBinding,
) {
	const durable = references?.durable_objects;
	return (
		["workers", "domains", "dispatch_namespace_outbounds", "queues"].every(
			(kind) => {
				const refs = references?.[kind];
				return Array.isArray(refs) && refs.length === 0;
			},
		) &&
		Array.isArray(durable) &&
		durable.length <= 1 &&
		durable.every(
			(ref) =>
				workspace?.type === "durable_object_namespace" &&
				workspace.class_name === "Workspace" &&
				typeof workspace.namespace_id === "string" &&
				id.test(workspace.namespace_id) &&
				ref.worker_id === workerId &&
				ref.namespace_id === workspace.namespace_id,
		)
	);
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

async function verifyCutPermissions(
	cf: ReturnType<typeof cloudflare>,
	account: string,
) {
	const verified = await cf<{ id?: string; status?: string }>(
		"/tokens/verify",
		"cut token verification",
	);
	check(
		verified?.status === "active" && verified.id && id.test(verified.id),
		"The cut requires a verified account-owned Cloudflare token.",
	);
	const details = await cf<{
		status?: string;
		policies?: {
			effect: string;
			resources: Record<string, unknown>;
			permission_groups: { name?: string }[];
		}[];
	}>(`/tokens/${verified.id}`, "cut token policy lookup");
	const policies = details?.policies;
	check(
		details?.status === "active" &&
			Array.isArray(policies) &&
			policies.every((policy) => policy.effect === "allow"),
		"Could not verify the cut token policy without deny rules.",
	);
	const permissions = new Set(
		policies.flatMap(({ resources, permission_groups }) =>
			resources?.[`com.cloudflare.api.account.${account}`] === "*"
				? permission_groups.map(({ name }) => name)
				: [],
		),
	);
	check(
		(permissions.has("Workers Admin") ||
			permissions.has("Workers Scripts Write")) &&
			permissions.has("D1 Write"),
		"The cut requires account-wide Workers creation/deletion and D1 Write. No resources were changed.",
	);
	console.log(
		"Cloudflare account-wide Worker replacement and D1 Write permissions verified.",
	);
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
	const {
		initialAdminEmail: email,
		initialAdminPassword: password,
		sessionSecretBinding: binding,
	} = site;
	const initial =
		validEmail(email) && validPassword(password)
			? { email, password }
			: undefined;
	check(
		!incumbent || initial,
		"Set initialAdminEmail and an initialAdminPassword of 12–128 characters in the Cordis manifest before replacement.",
	);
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
	const workspace = active?.WORKSPACES;
	async function noZoneRoutes() {
		const routes = await cf<unknown>(
			`/workers/services/${worker}/environments/production/routes?show_zonename=true`,
			"incumbent zone routes",
		);
		return Array.isArray(routes) && routes.length === 0;
	}
	if (incumbent) {
		check(
			target?.version === incumbent &&
				target.subdomain.enabled &&
				active &&
				!Object.hasOwn(active, "IDENTITY_DB") &&
				noExternalReferences(target, workspace) &&
				(await noZoneRoutes()),
			"Replacement is limited to the documented incumbent with no external references. If already replaced, dispatch normally.",
		);
		await verifyCutPermissions(cf, account);
	} else {
		check(
			!target || active?.IDENTITY_DB?.type === "d1",
			"The incumbent must be explicitly replaced, not updated.",
		);
	}

	const name = `${worker}-identity`;
	let db: D1 | undefined;
	if (target && !incumbent) {
		const databaseId = active?.IDENTITY_DB?.database_id;
		check(
			databaseId && uuid.test(databaseId),
			"The active Worker has no valid identity database binding.",
		);
		db = await cf<D1>(
			`/d1/database/${databaseId}`,
			"bound identity database lookup",
		);
	} else {
		const databases = await cf<D1[]>(
			`/d1/database?name=${name}&per_page=100`,
			"identity database lookup",
		);
		check(
			Array.isArray(databases) && databases.length < 100,
			"Could not establish one exact identity database.",
		);
		const matches = databases.filter((database) => database.name === name);
		check(matches.length <= 1, "Ambiguous identity database name.");
		db = matches[0];
		if (!db && incumbent)
			db = await cf<D1>("/d1/database", "identity database creation", "POST", {
				name,
			});
	}
	check(
		db && db.name === name && uuid.test(db.uuid),
		"The exact identity database was not found; only the initial cut may create it.",
	);
	const databaseId = db.uuid;
	const signingKey =
		active && !incumbent
			? active[binding]?.text
			: randomBytes(32).toString("hex");
	check(
		!target ||
			incumbent ||
			(active?.IDENTITY_DB?.database_id === databaseId &&
				active[binding]?.type === "plain_text"),
		"Refusing to change the active Worker’s identity database or signer binding.",
	);
	check(
		signingKey && /^[0-9a-f]{64}$/.test(signingKey),
		"The active Worker did not return the provisioned signing key; refusing to rotate it implicitly.",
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

	const batch: IdentityBatch = async (batch) => {
		const results = await cf<
			{ success?: boolean; results: Record<string, unknown>[] }[]
		>(`/d1/database/${databaseId}/query`, "D1 identity query", "POST", {
			batch,
		});
		check(
			Array.isArray(results) &&
				results.length === batch.length &&
				results.every((row) => row.success && Array.isArray(row.results)),
			"D1 did not execute the complete identity batch.",
		);
		return results;
	};
	const problem = await prepareIdentity(batch, incumbent ? initial : undefined);
	check(!problem, problem ?? "Identity was not ready.");
	await currentMain(isolated);
	const current = await activeWorker();
	check(
		current?.id === target?.id && current?.version === target?.version,
		"The Worker changed during preparation; no delete or upload was attempted.",
	);
	if (incumbent && current) {
		check(
			current.subdomain.enabled &&
				noExternalReferences(current, workspace) &&
				(await noZoneRoutes()),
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
	let live = await activeWorker();
	for (
		let attempt = 0;
		version && live?.version !== version && attempt < 10;
		attempt++
	) {
		await delay(2_000);
		live = await activeWorker();
	}
	check(
		version &&
			live?.version === version &&
			live.subdomain.enabled &&
			live.subdomain.previews_enabled === false &&
			(incumbent ? live.id !== target?.id : !target || live.id === target.id),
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
	if (incumbent && initial) await verifyInitialAdmin(origin, initial);
	console.log(`Deployed ${origin}/harness (${version}).`);
}

async function verifyInitialAdmin(
	origin: string,
	{ email, password }: { email: string; password: string },
) {
	const post = (path: string, headers: HeadersInit, body?: URLSearchParams) =>
		fetch(`${origin}${path}`, {
			method: "POST",
			headers: { origin, ...headers },
			body,
			redirect: "manual",
			signal: AbortSignal.timeout(15_000),
		});
	const login = await post(
		"/login",
		{},
		new URLSearchParams({ email, password }),
	);
	await login.body?.cancel();
	const cookie = login.headers
		.getSetCookie()
		.find((value) => value.startsWith("__Host-mtmh.session_token="))
		?.split(";", 1)[0];
	check(
		login.status === 303 &&
			login.headers.get("location") === "/harness" &&
			cookie,
		"The deployed administrator could not sign in.",
	);
	try {
		const admin = await fetch(`${origin}/admin`, {
			method: "HEAD",
			headers: { cookie },
			redirect: "manual",
			signal: AbortSignal.timeout(15_000),
		});
		check(
			admin.status === 200,
			"The deployed account did not have administrator access.",
		);
	} finally {
		const logout = await post("/account/logout", { cookie });
		await logout.body?.cancel();
		check(
			logout.status === 303 && logout.headers.get("location") === "/login",
			"The deployed verification session could not be signed out.",
		);
	}
	console.log("Initial administrator login, role and logout verified.");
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
