const { fetch: outboundFetch } = globalThis;

export async function fetch(
	input: Request | URL | string,
	init?: RequestInit,
): Promise<Response> {
	const request = new Request(input, { ...init, redirect: "manual" });
	const { protocol, username, password, pathname } = new URL(request.url);
	const allowed =
		(request.method === "GET" && pathname.endsWith("/models")) ||
		(request.method === "POST" &&
			/\/(chat\/completions|responses|messages|models\/[^/]+:streamGenerateContent)$/.test(
				pathname,
			));
	if (protocol !== "https:" || username || password || !allowed)
		throw new TypeError("Unsupported model request");
	const response = await outboundFetch(request);
	if (response.status >= 300 && response.status < 400) {
		await response.body?.cancel();
		return new Response("Model endpoints cannot redirect", { status: 502 });
	}
	return response;
}
