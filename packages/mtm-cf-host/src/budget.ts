type Usage = { minute: number; day: number; recent: number; total: number };
type Store = Pick<SyncKvStorage, "get" | "put">;

function next(usage: Usage | undefined, now: number): Usage {
	const minute = Math.floor(now / 60_000);
	const day = Math.floor(minute / 1440);
	const recent = usage?.minute === minute ? usage.recent + 1 : 1;
	const total = usage?.day === day ? usage.total + 1 : 1;
	return { minute, day, recent, total };
}

function limit(
	{ minute, day, recent, total }: Usage,
	perMinute = 10,
	perDay = 100,
	scope = "the shared workbench",
) {
	if (total > perDay)
		return {
			scope,
			rate: `${perDay} per UTC day`,
			reset: (day + 1) * 86_400_000,
		};
	if (recent > perMinute)
		return {
			scope,
			rate: `${perMinute} per minute`,
			reset: (minute + 1) * 60_000,
		};
	return undefined;
}

export function reserve(
	kv: Store,
	key: "sessions" | "uploads" | "management",
	now = Date.now(),
) {
	const usage = next(kv.get<Usage>(key), now);
	if (key === "sessions" ? limit(usage, 20, 200) : limit(usage)) return false;
	kv.put(key, usage);
	return true;
}

export function reserveConfiguration(
	kv: Store,
	path: string,
	space: string | undefined,
	now = Date.now(),
) {
	if (
		![
			"/api/settings/mutate",
			"/api/credentials/set",
			"/api/llm/discoverModels",
		].includes(path)
	)
		return;
	const current = kv.get<Usage & { spaces?: Map<string, Usage> }>("changes");
	const shared = next(current, now);
	let spaces = current?.day === shared.day ? current.spaces : undefined;
	let denied = limit(shared);
	if (space !== undefined) {
		spaces ??= new Map();
		const usage = next(spaces.get(space), now);
		const personal = limit(usage, 5, 50, "your space");
		if (personal && (!denied || personal.reset > denied.reset))
			denied = personal;
		if (!denied) spaces.set(space, usage);
	}
	if (!denied) {
		kv.put("changes", { ...shared, spaces });
		return;
	}
	const seconds = Math.ceil((denied.reset - now) / 1000);
	let message = `Configuration limit reached for ${denied.scope} (${denied.rate}). Retry in ${seconds}s.`;
	if (path === "/api/credentials/set")
		message +=
			" The key was not saved. If you just added a provider, reload the page and edit the existing provider.";
	return new Response(message, {
		status: 429,
		headers: { "cache-control": "no-store", "retry-after": String(seconds) },
	});
}
