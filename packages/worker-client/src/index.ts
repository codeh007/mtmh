type Session = {
	readonly signal: AbortSignal;
	fetch(path: string, init: RequestInit): Promise<Response>;
};

export function errorCode(error: unknown) {
	if (
		error &&
		typeof error === "object" &&
		"code" in error &&
		typeof error.code === "string"
	)
		return error.code;
}

export class RequestError extends Error {
	constructor(
		readonly code?: string,
		readonly status?: number,
	) {
		super(code ?? `HTTP ${status}`);
	}
}

export function isDenied(error: unknown) {
	return (
		error instanceof RequestError &&
		(error.status === 401 || error.status === 403)
	);
}

export function createWorkerClient(
	session: Session,
	lifetime: AbortSignal,
	onError?: (error: RequestError) => void,
) {
	const scope = AbortSignal.any([session.signal, lifetime]);
	async function read<T>(
		path: string,
		init: RequestInit,
		consume: (response: Response) => Promise<T> | T,
	) {
		const signal = init.signal ? AbortSignal.any([scope, init.signal]) : scope;
		signal.throwIfAborted();
		let failure: RequestError;
		try {
			const response = await session.fetch(path, { ...init, signal });
			signal.throwIfAborted();
			if (response.ok) return await consume(response);
			const code = errorCode(await response.json().catch(() => null));
			failure = new RequestError(code, response.status);
		} finally {
			signal.throwIfAborted();
		}
		onError?.(failure);
		throw failure;
	}
	function json<T>(
		path: string,
		schema: { parse(value: unknown): T },
		init: RequestInit = {},
	) {
		return read(path, init, async (response) =>
			schema.parse(await response.json()),
		);
	}
	return { signal: scope, read, json };
}
