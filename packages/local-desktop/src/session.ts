import { randomUUID } from "node:crypto";
import { EventEmitter, on } from "node:events";
import type { runDesktop, Target } from "./runtime.js";
import { type Snapshot, sizes } from "./types.ts";

export function session(
	unavailable: string | undefined,
	run: typeof runDesktop,
) {
	const lifetime = new AbortController();
	const changes = new EventEmitter();
	let current: Snapshot = {
		state: unavailable ? "unavailable" : "stopped",
		generation: "",
		size: sizes[1],
		connected: false,
		...(unavailable && { error: unavailable }),
	};
	let controller: AbortController | undefined;
	let task: Promise<void> | undefined;
	let target: Target | undefined;
	let viewer: (() => void) | undefined;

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

	function disconnect() {
		const close = viewer;
		viewer = undefined;
		target = undefined;
		close?.();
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
		} finally {
			disconnect();
			controller = undefined;
			publish({
				state: failure ? "failed" : "stopped",
				generation: "",
				size,
				connected: false,
				...(failure && { error: failure }),
			});
		}
	}

	function start(size: string) {
		if (lifetime.signal.aborted || current.state === "stopping")
			throw new Error("The desktop is stopping.");
		if (unavailable) throw new Error(unavailable);
		if (!sizes.some((value) => value === size))
			throw new Error("Unsupported desktop resolution.");
		if (!controller) {
			controller = new AbortController();
			publish({
				state: "starting",
				generation: randomUUID(),
				size,
				connected: false,
			});
			task = launch(controller.signal, size);
		}
		return current;
	}

	async function stop(generation: string) {
		if (!controller || current.generation !== generation)
			throw new Error("This desktop has already ended.");
		publish({ ...current, state: "stopping", connected: false });
		disconnect();
		controller.abort();
		await task;
		return current;
	}

	function acquire(generation: string, close: () => void) {
		if (!target || viewer || generation !== current.generation) return;
		viewer = close;
		publish({ ...current, connected: true });
		return {
			target,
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

	return { watch, start, stop, acquire, close, read: () => current };
}
