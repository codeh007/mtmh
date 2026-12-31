import { randomUUID } from "node:crypto";
import { EventEmitter, on } from "node:events";
import type { Context } from "@deepseek-ai/cordis";
import { driver as createDriver } from "./driver.ts";
import type { runDesktop, Target } from "./runtime.js";
import { type Snapshot, sizes } from "./types.ts";

type Owner = { id: string; ctx: Context };
const idle = {
	generation: "",
	revision: "",
	control: "user",
	assigned: false,
	switching: false,
	connected: false,
} as const;

export function session(
	unavailable: string | undefined,
	run: typeof runDesktop,
	connect: typeof createDriver = createDriver,
) {
	const lifetime = new AbortController();
	const changes = new EventEmitter();
	let current: Snapshot = {
		state: unavailable ? "unavailable" : "stopped",
		...idle,
		size: sizes[1],
		...(unavailable && { error: unavailable }),
	};
	let controller: AbortController | undefined;
	let task: Promise<void> | undefined;
	let target: Target | undefined;
	let viewer: (() => void | Promise<void>) | undefined;
	let owner: Owner | undefined;
	let driver: ReturnType<typeof createDriver> | undefined;
	let tail = Promise.resolve();
	let closing: Promise<void> | undefined;
	let detach: (() => Promise<void>) | undefined;

	function publish(snapshot: Snapshot) {
		current = snapshot;
		changes.emit("change", snapshot);
	}

	async function* watch(cancel: AbortSignal) {
		const signal = AbortSignal.any([cancel, lifetime.signal]);
		if (signal.aborted) return;
		const updates = on(changes, "change", { signal });
		try {
			yield current;
			for await (const [item] of updates) {
				if (signal.aborted) return;
				if (item === current) yield current;
			}
		} catch (error) {
			if (!signal.aborted) throw error;
		} finally {
			await updates.return?.();
		}
	}

	async function disconnect() {
		const close = viewer;
		viewer = undefined;
		if (close) closing = Promise.resolve(close());
		await closing;
	}

	async function launch(signal: AbortSignal, size: string) {
		let failure: string | undefined;
		try {
			await run(signal, size, (address) => {
				if (signal.aborted) return;
				target = address;
				publish({ ...current, state: "ready" });
			});
			if (!signal.aborted) failure = "Desktop exited unexpectedly.";
		} catch (error) {
			failure = error instanceof Error ? error.message : "Desktop failed.";
		}
		target = undefined;
		controller?.abort();
		owner = undefined;
		const release = detach;
		detach = undefined;
		const results = await Promise.allSettled([
			disconnect(),
			tail,
			driver?.close(),
			release?.(),
		]);
		if (results.some((result) => result.status === "rejected"))
			failure = "Could not confirm desktop cleanup.";
		driver = undefined;
		controller = undefined;
		closing = undefined;
		publish({
			...idle,
			state: failure ? "failed" : "stopped",
			size,
			...(failure && { error: failure }),
		});
	}

	function start(size: string, agent?: Owner) {
		if (
			lifetime.signal.aborted ||
			current.state === "stopping" ||
			controller?.signal.aborted
		)
			throw new Error("The desktop is stopping.");
		if (unavailable) throw new Error(unavailable);
		if (!sizes.some((value) => value === size))
			throw new Error("Unsupported desktop resolution.");
		if (controller) return current;
		const generation = randomUUID();
		if (agent) {
			detach = agent.ctx.effect(() => async () => {
				if (owner !== agent || generation !== current.generation) return;
				detach = undefined;
				await stop(generation);
			});
		}
		owner = agent;
		controller = new AbortController();
		publish({
			...idle,
			state: "starting",
			generation,
			size,
			revision: randomUUID(),
			...(agent && { assigned: true, sessionId: agent.id, control: "agent" }),
		});
		task = launch(controller.signal, size);
		return current;
	}

	async function stop(generation: string) {
		if (!controller || current.generation !== generation)
			throw new Error("This desktop has already ended.");
		if (!controller.signal.aborted) {
			publish({ ...current, state: "stopping", connected: false });
			controller.abort();
		}
		await task;
		return current;
	}

	function check(agent: Owner, revision: string) {
		if (!controller || owner !== agent)
			throw new Error("Desktop busy or not owned by this session.");
		if (
			controller.signal.aborted ||
			current.switching ||
			current.control !== "agent"
		)
			throw new Error("Desktop paused. Wait for the user to return control.");
		if (current.revision !== revision)
			throw new Error("Stale desktop revision. Observe again before acting.");
		return controller.signal;
	}

	async function execute<R>(
		agent: Owner,
		signal: AbortSignal,
		revision: string | undefined,
		operation: (
			driver: ReturnType<typeof createDriver>,
			revision: string,
			signal: AbortSignal,
		) => Promise<R>,
	) {
		signal.throwIfAborted();
		const opened =
			!controller && revision === undefined
				? start(sizes[1], agent)
				: undefined;
		const expected = revision ?? current.revision;
		const combined = AbortSignal.any([signal, check(agent, expected)]);
		const pending = tail.then(async () => {
			combined.throwIfAborted();
			if (!target) {
				for await (const state of watch(combined))
					if (state.state !== "starting") break;
			}
			combined.throwIfAborted();
			check(agent, expected);
			if (!target) throw new Error("Desktop not ready.");
			driver ??= connect(target);
			const value = await operation(driver, expected, combined);
			combined.throwIfAborted();
			check(agent, expected);
			return value;
		});
		tail = pending.then(
			() => {},
			() => {},
		);
		try {
			return await pending;
		} catch (error) {
			if (
				opened &&
				current.generation === opened.generation &&
				current.revision === opened.revision &&
				!current.switching &&
				current.control === "agent" &&
				!signal.aborted
			)
				await stop(opened.generation);
			throw error;
		}
	}

	async function control(
		generation: string,
		revision: string,
		next: Snapshot["control"],
	) {
		if (
			!owner ||
			!target ||
			current.state !== "ready" ||
			current.switching ||
			current.generation !== generation ||
			current.revision !== revision ||
			current.control === next ||
			!["agent", "user"].includes(next)
		)
			throw new Error("Desktop control changed. Refresh before switching.");
		publish({ ...current, switching: true, connected: false });
		await Promise.all([disconnect(), tail]);
		if (
			!target ||
			current.generation !== generation ||
			current.state !== "ready"
		)
			throw new Error("Desktop ended during handoff.");
		publish({
			...current,
			switching: false,
			revision: randomUUID(),
			control: next,
		});
		return current;
	}

	function acquire(generation: string, close: () => void | Promise<void>) {
		if (
			!target ||
			viewer ||
			current.switching ||
			current.state !== "ready" ||
			generation !== current.generation
		)
			return;
		viewer = close;
		publish({ ...current, connected: true });
		return {
			target,
			writable: current.control === "user",
			release() {
				if (viewer !== close) return;
				viewer = undefined;
				publish({ ...current, connected: false });
			},
		};
	}
	async function close() {
		lifetime.abort();
		if (controller) await stop(current.generation);
	}
	return {
		watch,
		start,
		stop,
		acquire,
		close,
		control,
		execute,
		finish(agent: Owner, revision: string) {
			check(agent, revision);
			return stop(current.generation);
		},
		read: () => current,
	};
}
