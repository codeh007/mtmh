{
	const windowId = crypto.randomUUID();
	let mux;
	const transport = {
		createWebSocket(href) {
			const url = new URL(href);
			if (url.host === location.host && url.pathname === "/api/remote.mux") {
				url.searchParams.set("windowId", windowId);
				mux = new WebSocket(url);
				return mux;
			}
			return new WebSocket(url);
		},
		async fetch(input, init) {
			const request = input instanceof Request ? input : undefined;
			const url = new URL(request ? request.url : input, document.baseURI);
			if (url.origin !== location.origin || !url.pathname.startsWith("/api/"))
				return fetch(input, init);
			const headers = new Headers(init?.headers ?? request?.headers);
			headers.set("x-mtm-window", windowId);
			const peer = mux?.readyState === WebSocket.OPEN ? mux : undefined;
			const response = await fetch(input, { ...init, headers });
			if (
				peer &&
				peer === mux &&
				response.status === 409 &&
				response.headers.has("x-mtm-peer-lost")
			) {
				peer.close(4000, "Stream generation lost");
			}
			return response;
		},
	};
	globalThis.__DSH_TRANSPORT__ = transport;
	globalThis.__DSH_FILE_UPLOAD__ = transport;
}
