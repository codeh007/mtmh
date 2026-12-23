export const binaryUploadPath = "/api/session/uploadFileBinary";

const maximumBodyBytes = 5 * 1024 * 1024;

export async function boundedRequest(request: Request, headers: Headers) {
	const tooLarge = () =>
		new Response(null, {
			status: 413,
			headers: { "cache-control": "no-store" },
		});
	if (Number(headers.get("content-length")) > maximumBodyBytes)
		return tooLarge();
	const reader = request.body?.getReader();
	if (!reader) return new Request(request, { headers });
	let body = new Uint8Array(0);
	let bytes = 0;
	try {
		while (true) {
			const chunk = await reader.read();
			if (chunk.done) break;
			const end = bytes + chunk.value.byteLength;
			if (end > maximumBodyBytes) {
				await reader.cancel().catch(() => {});
				return tooLarge();
			}
			if (end > body.length) {
				const grown = new Uint8Array(
					Math.min(maximumBodyBytes, Math.max(end, body.length * 2)),
				);
				grown.set(body);
				body = grown;
			}
			body.set(chunk.value, bytes);
			bytes = end;
		}
	} finally {
		reader.releaseLock();
	}
	headers.delete("content-length");
	return new Request(request.url, {
		method: request.method,
		headers,
		body: body.subarray(0, bytes),
		signal: request.signal,
	});
}

type Usage = { minute: number; day: number; recent: number; total: number };

export function limitRequest({ kv }: DurableObjectStorage, path: string) {
	const category = limits.get(path);
	if (!category) return;
	const perMinute = category === "sessions" ? 20 : 10;
	const perDay = perMinute * 10;
	const key = `budget:${category}`;
	const previous = kv.get<Usage>(key);
	const now = Date.now();
	const minute = Math.floor(now / 60_000);
	const day = Math.floor(minute / 1440);
	const recent = previous?.minute === minute ? previous.recent + 1 : 1;
	const total = previous?.day === day ? previous.total + 1 : 1;
	const reset =
		total > perDay
			? (day + 1) * 86_400_000
			: recent > perMinute
				? (minute + 1) * 60_000
				: undefined;
	if (reset === undefined) {
		kv.put(key, { minute, day, recent, total });
		return;
	}
	const seconds = Math.ceil((reset - now) / 1000);
	const rate =
		total > perDay ? `${perDay} per UTC day` : `${perMinute} per minute`;
	let message = `Request limit reached (${rate}). Retry in ${seconds}s.`;
	if (path === "/api/credentials/set")
		message +=
			" The key was not saved. If you just added a provider, reload the page and edit the existing provider.";
	return new Response(message, {
		status: 429,
		headers: { "cache-control": "no-store", "retry-after": String(seconds) },
	});
}

const limits = new Map([
	["/api/session/create", "sessions"],
	[binaryUploadPath, "uploads"],
	["/api/fileUploads/upload", "uploads"],
	["/api/settings/mutate", "configuration"],
	["/api/credentials/set", "configuration"],
	["/api/llm/discoverModels", "configuration"],
]);
