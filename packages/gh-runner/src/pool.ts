import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { type FileHandle, open, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import {
	type PoolState,
	type RunnerConfig,
	runnerLabels,
	type Slot,
	validRepository,
} from "./types.ts";

const IMAGE = "ghcr.io/codeh007/mtm-gh-runner:0.3.5";
const DIND =
	"docker:29.3.0-dind@sha256:1ba18449911d01f477a3fc104123c85d677addc60701b14b3fcb5381f9c4a537";
const PREFIX = "mtmh-gh-runner";
const LOCK = "/tmp/mtm-gh-runner.lock";
const LEGACY = /^mtm-gh-runner-\d+(?:-dind)?$/;
const API = ["api", "--hostname", "github.com"];
const SOCKET = "--host=unix:///var/run/docker.sock";
const LABEL = `io.mtmh.gh-runner.`;
const fields = [
	"owner",
	"repository",
	"slot",
	"kind",
	"runner-name",
	"runner-id",
];
const format = [
	"{{.ID}}",
	"{{.Names}}",
	"{{.State}}",
	"{{.Status}}",
	...fields.map((k) => `{{.Label "${LABEL}${k}"}}`),
].join("\t");
const execute = promisify(execFile);

type Run = (
	program: "gh" | "docker",
	args: string[],
	options?: { env?: NodeJS.ProcessEnv; signal?: AbortSignal; timeout?: number },
) => Promise<string>;
interface Options {
	run?: Run;
	now?: () => number;
	lockPath?: string;
	schedule?: (tick: () => void, ms: number) => () => void;
}
interface Container {
	id: string;
	state: string;
	failed: boolean;
}
interface Pair {
	index: number;
	name: string;
	runnerId: number;
	runner?: Container;
	dind?: Container;
}
interface Registration {
	name: string;
	online: boolean;
	busy: boolean;
}
class PoolError extends Error {}

const command: Run = async (program, args, options) => {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		GH_PROMPT_DISABLED: "1",
		GH_NO_UPDATE_NOTIFIER: "1",
		...options?.env,
	};
	if (program === "docker") {
		delete env.GH_TOKEN;
		delete env.GITHUB_TOKEN;
		delete env.GH_ENTERPRISE_TOKEN;
		delete env.GITHUB_ENTERPRISE_TOKEN;
	}
	const { stdout } = await execute(program, args, {
		env,
		encoding: "utf8",
		signal: options?.signal,
		timeout: options?.timeout ?? 15000,
		killSignal: "SIGKILL",
		maxBuffer: 4 * 1024 * 1024,
	});
	return stdout.trimEnd();
};

function session(run: Run, signal: AbortSignal): Run {
	return async (program, args, options) => {
		signal.throwIfAborted();
		let result: string;
		try {
			result = await run(program, args, { ...options, signal });
		} catch {
			throw new PoolError(
				program === "gh"
					? "GitHub request failed. Check login, permissions and API limits."
					: "Docker operation failed. Check the daemon, access and images.",
			);
		}
		signal.throwIfAborted();
		return result;
	};
}

function positive(value: string) {
	return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}

async function verify(repo: string, run: Run) {
	if (process.platform !== "linux")
		throw new PoolError("The runner controller requires Linux.");
	await run("gh", ["auth", "status", "--hostname", "github.com"]);
	const arch = await run("docker", [
		"info",
		"--format",
		"{{.OSType}}/{{.Architecture}}",
	]);
	if (!/^linux\/(amd64|x86_64|x64)$/.test(arch))
		throw new PoolError("Docker must run Linux x64 containers.");
	const [name, admin] = (
		await run("gh", [
			...API,
			`repos/${repo}`,
			"--jq",
			"[.full_name, .permissions.admin] | @tsv",
		])
	).split("\t");
	if (name.toLowerCase() !== repo.toLowerCase() || admin !== "true")
		throw new PoolError(
			"Verify the exact GitHub repository name and administrator access.",
		);
}

function lines(text: string) {
	return text.split("\n").filter(Boolean);
}

export async function checkRepository(
	repository: string,
	signal: AbortSignal,
	run: Run = command,
): Promise<string> {
	if (!validRepository(repository))
		throw new PoolError("Repository must be owner/repo");
	const call = session(run, signal);
	try {
		await verify(repository, call);
		const count = await call("gh", [
			...API,
			`repos/${repository}/actions/runners?per_page=1`,
			"--jq",
			".total_count",
		]);
		if (!/^\d+$/.test(count))
			throw new PoolError("GitHub runner access could not be verified.");
		const names = await call("docker", [
			"ps",
			"--all",
			"--format",
			"{{.Names}}",
		]);
		if (lines(names).some((name) => LEGACY.test(name)))
			throw new PoolError(
				"Legacy mtm-gh-runner containers exist. Drain the old launcher first.",
			);
		return "GitHub.com login, repository administration, runner list and Linux x64 Docker verified. JIT creation was not attempted.";
	} catch (error) {
		if (signal.aborted) throw new PoolError("Check cancelled");
		throw error instanceof PoolError
			? error
			: new PoolError("Repository check failed.");
	}
}

async function lock(path: string): Promise<FileHandle> {
	let handle: FileHandle | undefined;
	try {
		handle = await open(
			path,
			constants.O_RDONLY |
				constants.O_CREAT |
				constants.O_NOFOLLOW |
				constants.O_NONBLOCK,
			0o600,
		);
		if (!(await handle.stat()).isFile())
			throw new PoolError("Invalid lock file.");
		const fd = handle.fd;
		await new Promise<void>((resolve, reject) => {
			const child = spawn("flock", ["--nonblock", "3"], {
				stdio: ["ignore", "ignore", "ignore", fd],
				timeout: 2000,
				killSignal: "SIGKILL",
			});
			child.once("error", reject);
			child.once("close", (code) => (code === 0 ? resolve() : reject()));
		});
		return handle;
	} catch {
		await handle?.close();
		throw new PoolError(
			"Cannot acquire the host lock. Check flock and other runner controllers, including mtm-gh-runner.",
		);
	}
}

function digest(key: string) {
	return createHash("sha256").update(key).digest("hex").slice(0, 24);
}

async function inventory(run: Run, owner: string, repo: string) {
	const rows = await run("docker", [
		"ps",
		"--all",
		"--no-trunc",
		"--format",
		format,
	]);
	const pairs = new Map<number, Pair>();
	for (const row of lines(rows)) {
		const [
			id,
			container,
			state,
			detail,
			who,
			where,
			slot,
			kind,
			name,
			registration,
		] = row.split("\t");
		if (LEGACY.test(container))
			throw new PoolError(
				"Legacy mtm-gh-runner containers exist. Drain the old launcher first.",
			);
		if (!who && !container.startsWith(`${PREFIX}-`)) continue;
		if (who !== owner || where !== repo)
			throw new PoolError(
				"Another profile or repository owns runner resources. Drain that pool first.",
			);
		if (
			!/^[a-f0-9]{64}$/.test(id) ||
			!/^(0|[1-9]\d{0,5})$/.test(slot) ||
			!positive(registration) ||
			(kind !== "dind" && kind !== "runner") ||
			!new RegExp(`^${PREFIX}-${owner}-${slot}-[a-f0-9]{16}$`).test(name) ||
			container !== (kind === "runner" ? name : `${name}-dind`)
		)
			throw new PoolError(
				"Unverified runner ownership. No containers were changed.",
			);
		const index = Number(slot);
		const pair: Pair = pairs.get(index) ?? {
			index,
			name,
			runnerId: Number(registration),
		};
		if (
			pair[kind] ||
			pair.name !== name ||
			pair.runnerId !== Number(registration)
		)
			throw new PoolError(
				"Conflicting slot identities. Check the Docker inventory.",
			);
		pair[kind] = {
			id,
			state,
			failed: state === "dead" || /^Exited \([1-9]/.test(detail),
		};
		pairs.set(index, pair);
	}
	return [...pairs.values()].sort((a, b) => a.index - b.index);
}

async function registrations(run: Run, repo: string) {
	const raw = await run("gh", [
		...API,
		"--paginate",
		`repos/${repo}/actions/runners?per_page=100`,
		"--jq",
		".runners[] | [.id, .name, .status, .busy] | @tsv",
	]);
	const result = new Map<number, Registration>();
	for (const row of lines(raw)) {
		const [id, name, status, busy] = row.split("\t");
		if (
			!positive(id) ||
			!name ||
			!["online", "offline"].includes(status) ||
			!["true", "false"].includes(busy) ||
			result.has(Number(id))
		)
			throw new PoolError(
				"Invalid or changing GitHub runner inventory. Retrying.",
			);
		result.set(Number(id), {
			name,
			online: status === "online",
			busy: busy === "true",
		});
	}
	return result;
}

async function jobLinks(run: Run, repo: string, busy: Set<number>) {
	const result = new Map<number, string>();
	const runs = await run(
		"gh",
		[
			...API,
			`repos/${repo}/actions/runs?status=in_progress&per_page=5`,
			"--jq",
			".workflow_runs[].id",
		],
		{ timeout: 5000 },
	);
	for (const id of lines(runs).slice(0, 5)) {
		if (!positive(id) || result.size === busy.size) break;
		const jobs = await run(
			"gh",
			[
				...API,
				`repos/${repo}/actions/runs/${id}/jobs?per_page=100`,
				"--jq",
				'.jobs[] | select(.status=="in_progress" and .runner_id!=null) | [.runner_id,.id] | @tsv',
			],
			{ timeout: 5000 },
		);
		for (const row of lines(jobs)) {
			const [runner, job] = row.split("\t");
			if (positive(runner) && busy.has(Number(runner)) && positive(job))
				result.set(
					Number(runner),
					`https://github.com/${repo}/actions/runs/${id}/job/${job}`,
				);
		}
	}
	return result;
}

async function reconcile(
	run: Run,
	repo: string,
	pair: Pair,
	remote: Registration | undefined,
): Promise<Slot | undefined> {
	const { runner, dind, index, name, runnerId } = pair;
	const slot: Slot = {
		index,
		name,
		runnerId,
		status: "unknown",
		draining: false,
	};
	if (remote && remote.name !== name) return slot;
	if (runner && !["exited", "dead"].includes(runner.state)) {
		if (runner.state === "running" && remote)
			slot.status = remote.online ? (remote.busy ? "busy" : "idle") : "offline";
		return slot;
	}
	if (remote?.busy || remote?.online) return slot;
	if (runner) {
		if (remote)
			await run("gh", [
				...API,
				"--method",
				"DELETE",
				`repos/${repo}/actions/runners/${runnerId}`,
			]);
		await run("docker", ["rm", "--volumes", runner.id]);
	}
	if (dind) await run("docker", ["rm", "--force", "--volumes", dind.id]);
	return undefined;
}

async function launch(
	run: Run,
	config: RunnerConfig,
	owner: string,
	index: number,
	signal: AbortSignal,
): Promise<Slot> {
	const repository = config.repository.toLowerCase();
	const name = `${PREFIX}-${owner}-${index}-${randomBytes(8).toString("hex")}`;
	const request = [
		...API,
		"--method",
		"POST",
		`repos/${repository}/actions/runners/generate-jitconfig`,
		"-f",
		`name=${name}`,
		"-F",
		`runner_group_id=${config.groupId}`,
		"--jq",
		"[.runner.id,.encoded_jit_config] | @tsv",
	];
	for (const label of runnerLabels(config))
		request.push("-f", `labels[]=${label}`);
	const [id, jit] = (await run("gh", request)).split("\t");
	if (!positive(id) || !jit)
		throw new PoolError("Invalid GitHub JIT response. Will retry.");
	const options = (kind: "runner" | "dind") => {
		const values = [owner, repository, index, kind, name, id];
		return [
			"run",
			"--detach",
			"--name",
			kind === "runner" ? name : `${name}-dind`,
			"--cpu-shares",
			"512",
			...fields.flatMap((key, i) => ["--label", `${LABEL}${key}=${values[i]}`]),
		];
	};
	const dind = await run(
		"docker",
		[
			...options("dind"),
			"--privileged",
			"--memory",
			"2g",
			"--volume",
			"/var/lib/docker",
			DIND,
			"dockerd",
			SOCKET,
			"--host=tcp://127.0.0.1:2375",
			"--tls=false",
		],
		{ timeout: 120000 },
	);
	if (!/^[0-9a-f]{64}$/.test(dind))
		throw new PoolError("DinD identity unavailable. Will recheck Docker.");
	for (let attempt = 0; ; attempt++) {
		try {
			await run(
				"docker",
				[
					"exec",
					dind,
					"docker",
					SOCKET,
					"info",
					"--format",
					"{{.ServerVersion}}",
				],
				{ timeout: 3000 },
			);
			break;
		} catch {
			signal.throwIfAborted();
			if (attempt >= 29)
				throw new PoolError("DinD did not become ready. Will recheck Docker.");
			await sleep(1000, undefined, { signal });
		}
	}
	const cache = `${PREFIX}-${digest(`${owner}:${repository}`)}-${index}-cache`;
	await run(
		"docker",
		[
			...options("runner"),
			"--network",
			`container:${dind}`,
			"--volume",
			`${cache}:/opt/cache`,
			"--memory",
			"6g",
			"--env",
			"DOCKER_HOST=tcp://127.0.0.1:2375",
			"--env",
			"ACTIONS_RUNNER_PRINT_LOG_TO_STDOUT=0",
			"--env",
			"ACTIONS_RUNNER_INPUT_JITCONFIG",
			IMAGE,
			"/home/runner/run.sh",
		],
		{ env: { ACTIONS_RUNNER_INPUT_JITCONFIG: jit }, timeout: 120000 },
	);
	return {
		index,
		name,
		runnerId: Number(id),
		status: "starting",
		draining: false,
	};
}

function schedule(tick: () => void, ms: number) {
	const timer = setTimeout(tick, ms).unref();
	return () => clearTimeout(timer);
}

export function createPool(
	profileHome: string,
	onChange: (state: PoolState) => void,
	options: Options = {},
) {
	const now = options.now ?? Date.now;
	const owner = digest(profileHome);
	const marker = join(profileHome, ".mtmh-gh-runner.active");
	let handle: FileHandle | undefined;
	let slots: Slot[] = [];
	let lastSync: number | null = null;
	let links = new Map<number, string>();
	let refreshJobs = 0;
	let current: RunnerConfig | undefined;
	let controller: AbortController | undefined;
	let active: Promise<void> | undefined;
	let cancel: (() => void) | undefined;
	let closed = false;
	let failures = 0;

	async function release() {
		await handle?.close();
		handle = undefined;
	}

	async function sync(config: RunnerConfig, signal: AbortSignal) {
		const repo = config.repository.toLowerCase();
		const target = config.enabled ? config.concurrency : 0;
		const run = session(options.run ?? command, signal);
		if (!repo && !target) {
			slots = [];
			await release();
			return;
		}
		if (!validRepository(config.repository))
			throw new PoolError("Repository must be owner/repo");
		if (!target && !handle && !slots.length) {
			const marked = await stat(marker).catch((e: NodeJS.ErrnoException) => {
				if (e.code !== "ENOENT") throw e;
				return undefined;
			});
			if (!marked) return;
		}
		signal.throwIfAborted();
		handle ??= await lock(options.lockPath ?? LOCK);
		let pairs: Pair[];
		try {
			pairs = await inventory(run, owner, repo);
		} catch (error) {
			await release();
			throw error;
		}
		if (!target && !pairs.length) {
			await unlink(marker).catch((e: NodeJS.ErrnoException) => {
				if (e.code !== "ENOENT") throw e;
			});
			slots = [];
			await release();
			return;
		}
		slots = pairs.map(({ index, name, runnerId }) => ({
			index,
			name,
			runnerId,
			status: "unknown",
			draining: false,
		}));
		if (target && !pairs.length) await verify(repo, run);
		const remote = await registrations(run, repo);
		const remaining: Slot[] = [];
		let failed = false;
		for (const pair of pairs) {
			const slot = await reconcile(run, repo, pair, remote.get(pair.runnerId));
			if (slot) remaining.push(slot);
			else if (pair.runner?.failed) failed = true;
		}
		slots = remaining;
		if (!target && !slots.length) {
			await unlink(marker).catch((e: NodeJS.ErrnoException) => {
				if (e.code !== "ENOENT") throw e;
			});
			await release();
			return;
		}
		if (target && failed)
			throw new PoolError(
				"A runner exited unsuccessfully. Replenishment will retry with backoff.",
			);
		if (slots.length < target) {
			if (pairs.length) await verify(repo, run);
			signal.throwIfAborted();
			const file = await open(
				marker,
				constants.O_CREAT |
					constants.O_RDONLY |
					constants.O_NOFOLLOW |
					constants.O_NONBLOCK,
				0o600,
			);
			await file.close();
			for (let index = 0; slots.length < target; index++) {
				if (slots.some((slot) => slot.index === index)) continue;
				slots.push(await launch(run, config, owner, index, signal));
			}
		}
		const busy = new Set(
			slots.flatMap((s) =>
				s.status === "busy" && s.runnerId ? [s.runnerId] : [],
			),
		);
		if (!busy.size) {
			links.clear();
			refreshJobs = 0;
		} else if (now() >= refreshJobs) {
			links = await jobLinks(run, repo, busy).catch(
				() => new Map<number, string>(),
			);
			refreshJobs = now() + 30000;
		}
		for (const slot of slots) {
			const url = slot.runnerId && links.get(slot.runnerId);
			if (url && slot.status === "busy") slot.jobUrl = url;
		}
	}

	function start() {
		if (closed || active || !current) return;
		const config = current;
		const abort = new AbortController();
		controller = abort;
		active = (async () => {
			let error: string | undefined;
			try {
				await sync(config, abort.signal);
				abort.signal.throwIfAborted();
				lastSync = now();
				failures = 0;
			} catch (cause) {
				if (abort.signal.aborted) return;
				failures++;
				error =
					cause instanceof PoolError
						? cause.message
						: "Runner synchronization failed. Check the profile and local environment.";
				slots = slots.map(({ index, name, runnerId }) => ({
					index,
					name,
					runnerId,
					status: "unknown",
					draining: false,
				}));
			}
			slots.sort((a, b) => a.index - b.index);
			const target = config.enabled ? config.concurrency : 0;
			onChange({
				slots: slots.map((slot, i) => ({ ...slot, draining: i >= target })),
				lastSync,
				...(error ? { error } : {}),
			});
		})().finally(() => {
			active = undefined;
			if (closed) return;
			if (current !== config) {
				start();
				return;
			}
			if (config.enabled || slots.length || failures)
				cancel = (options.schedule ?? schedule)(
					start,
					5000 * 2 ** Math.min(failures, 5),
				);
		});
	}

	function update(next: RunnerConfig) {
		if (closed) return;
		if (current && next.repository !== current.repository) {
			if (current.enabled || slots.length || handle) {
				onChange({
					slots: slots.map((slot) => ({
						...slot,
						draining: !current?.enabled || slot.draining,
					})),
					lastSync,
					error: "Stop and drain the current repository before changing it.",
				});
				return;
			}
			lastSync = null;
			links.clear();
		}
		if (
			current &&
			current.repository === next.repository &&
			current.concurrency === next.concurrency &&
			current.labels === next.labels &&
			current.enabled === next.enabled &&
			current.groupId === next.groupId
		)
			return;
		current = { ...next };
		cancel?.();
		controller?.abort();
		start();
	}

	async function close() {
		closed = true;
		cancel?.();
		controller?.abort();
		const settled = Promise.resolve(active).then(release);
		await Promise.race([settled, sleep(4000, undefined, { ref: false })]);
	}
	return { update, close };
}
