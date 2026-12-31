import type { State } from "./types.ts";
export class Control {
	mode: State["mode"] = "agent";
	epoch = 0;
	owner?: symbol;
	private tail = Promise.resolve();
	private readonly changed: () => void;
	constructor(changed: () => void) {
		this.changed = changed;
	}
	private set(mode: State["mode"], owner?: symbol) {
		this.epoch++;
		this.mode = mode;
		this.owner = owner;
		this.changed();
	}
	admit() {
		if (this.mode !== "agent")
			throw new Error(
				"Browser paused for human control. Wait for explicit handback, then take a fresh snapshot.",
			);
		return this.epoch;
	}
	async run<T>(epoch: number, action: () => Promise<T>) {
		if (this.admit() !== epoch)
			throw new Error("Browser control changed. Observe the page again.");
		const result = action();
		this.tail = result.then(
			() => {},
			() => {},
		);
		return result;
	}
	async take(owner: symbol) {
		if (this.owner) throw new Error("Browser already in use.");
		this.set("pending", owner);
		await this.tail;
		if (this.owner === owner) this.set("human", owner);
	}
	async input(owner: symbol, epoch: number, action: () => Promise<void>) {
		if (this.mode !== "human" || owner !== this.owner || epoch !== this.epoch)
			throw new Error("Control expired.");
		const task = this.tail.then(() => {
			if (owner !== this.owner || epoch !== this.epoch)
				throw new Error("Control expired.");
			return action();
		});
		this.tail = task.catch(() => {});
		return task;
	}
	async release(owner: symbol) {
		if (this.mode !== "human" || owner !== this.owner)
			throw new Error("Not the operator.");
		this.mode = "pending";
		this.changed();
		await this.tail;
		if (this.owner === owner) this.set("agent");
	}
	drop(owner: symbol, cleanup?: () => Promise<void>) {
		if (this.owner !== owner) return;
		if (cleanup) this.tail = this.tail.then(cleanup).catch(() => {});
		this.set("paused");
	}
	reset() {
		this.set("agent");
	}
}
