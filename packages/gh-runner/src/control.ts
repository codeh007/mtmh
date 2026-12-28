import {
	defaults,
	type PoolState,
	type RunnerConfig,
	repositoryPinned,
	type Snapshot,
	validRepository,
} from "./types.ts";

function validate(config: RunnerConfig) {
	if (
		(config.enabled || config.repository) &&
		!validRepository(config.repository)
	)
		throw new Error("Choose a trusted GitHub repository in owner/repo format.");
	for (const value of [config.concurrency, config.agentLimit]) {
		if (!Number.isInteger(value) || value < 1 || value > 32)
			throw new Error(
				"Concurrency and the Agent limit must be integers from 1 to 32.",
			);
	}
	if (!Number.isSafeInteger(config.groupId) || config.groupId < 1)
		throw new Error("Runner group ID must be a positive integer.");
	if (
		config.labels &&
		(config.labels.length > 1024 ||
			config.labels
				.split(",")
				.some((label) => !/^[a-z0-9_.:-]{1,100}$/i.test(label.trim())))
	)
		throw new Error(
			"Use comma-separated labels of 1–100 letters, digits or . _ : - (1024 characters total).",
		);
}

interface Operations {
	check(repository: string, signal: AbortSignal): Promise<unknown>;
	persist(patch: Partial<RunnerConfig>, revision: number): Promise<void>;
	update(config: RunnerConfig): void;
}

export function control(operations: Operations) {
	const lifetime = new AbortController();
	const listeners = new Set<() => void>();
	let current: Snapshot = {
		config: defaults,
		revision: -1,
		slots: [],
		lastSync: null,
	};
	function notify(snapshot: Snapshot) {
		current = snapshot;
		for (const wake of listeners) wake();
	}
	let configError: string | undefined;
	let pool: PoolState = { slots: [], lastSync: null };
	function publish(
		state: PoolState,
		config = current.config,
		revision = current.revision,
	) {
		pool = state;
		notify({
			...pool,
			config,
			revision,
			...(configError ? { error: configError } : {}),
		});
	}
	function validateChange(next: RunnerConfig) {
		validate(next);
		const before = current.config;
		if (before.repository !== next.repository && repositoryPinned(before, pool))
			throw new Error(
				"Stop replenishment and wait for all runners to exit and sync before switching repository.",
			);
	}
	function configure(config: RunnerConfig, revision: number) {
		const previous = current.config;
		try {
			validateChange(config);
			configError = undefined;
		} catch (error) {
			config = { ...previous, enabled: false, agentAccess: "off" };
			configError = `${(error as Error).message} Replenishment paused. Save corrected settings before restarting.`;
		}
		const changed = config.repository !== previous.repository;
		const restart =
			current.revision < 0 ||
			changed ||
			previous.enabled !== config.enabled ||
			previous.concurrency !== config.concurrency ||
			previous.groupId !== config.groupId ||
			previous.labels !== config.labels;
		if (changed) pool = { slots: [], lastSync: null };
		else if (restart)
			pool = {
				...pool,
				lastSync: previous.enabled !== config.enabled ? null : pool.lastSync,
				slots: pool.slots.map((slot, i) => ({
					...slot,
					draining: !config.enabled || i >= config.concurrency,
				})),
			};
		publish(pool, config, revision);
		if (restart) operations.update(config);
	}
	function assertCurrent(revision: number) {
		if (
			lifetime.signal.aborted ||
			revision !== current.revision ||
			revision < 0
		)
			throw new Error(
				"Runner settings changed. Reload the latest settings and try again.",
			);
	}
	async function save(
		patch: Partial<RunnerConfig>,
		revision: number,
		signal = lifetime.signal,
	) {
		assertCurrent(revision);
		const before = current.config;
		const next = { ...before, ...patch };
		validateChange(next);
		if (next.enabled && !before.enabled) {
			if (configError) throw new Error(configError);
			await operations.check(
				next.repository,
				AbortSignal.any([lifetime.signal, signal]),
			);
			assertCurrent(revision);
			validateChange(next);
		}
		signal.throwIfAborted();
		await operations.persist(configError ? next : patch, revision);
		return current;
	}
	async function* watch(signal: AbortSignal) {
		let last: Snapshot | undefined;
		while (!signal.aborted && !lifetime.signal.aborted) {
			if (current !== last) {
				last = current;
				yield last;
			} else {
				const { promise, resolve } = Promise.withResolvers<void>();
				const wake = () => resolve();
				listeners.add(wake);
				signal.addEventListener("abort", wake, { once: true });
				await promise;
				signal.removeEventListener("abort", wake);
				listeners.delete(wake);
			}
		}
	}
	return {
		read: () => current,
		configure,
		publish,
		save,
		watch,
		close() {
			lifetime.abort();
			for (const wake of listeners) wake();
		},
	};
}
