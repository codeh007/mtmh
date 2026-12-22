globalThis.__DSH_BOOT__ = __MTM_GRAPH__;
globalThis.__DSH_REMOTE_ACCESS__ = __MTM_ACCESS__;

{
	const windowId = crypto.randomUUID();
	const session = __MTM_SESSION__;
	let mux;
	globalThis.__DSH_TRANSPORT__ = {
		createWebSocket(href) {
			const url = new URL(href);
			if (url.host === location.host && url.pathname === "/api/remote.mux") {
				url.searchParams.set("windowId", windowId);
				if (session) url.searchParams.set("session", session);
				mux = new WebSocket(url);
				return mux;
			}
			return new WebSocket(url);
		},
		async fetch(input, init) {
			const url = new URL(input, document.baseURI);
			if (url.origin !== location.origin) return fetch(input, init);
			const headers = new Headers(init.headers);
			headers.set("x-mtm-window", windowId);
			if (session) headers.set("x-mtm-session", session);
			const peer = mux?.readyState === WebSocket.OPEN ? mux : undefined;
			const response = await fetch(url, { ...init, headers });
			if (peer && peer === mux && response.headers.has("x-mtm-peer-lost"))
				peer.close(4000, "Stream generation lost");
			if (response.status === 429 && response.headers.has("retry-after"))
				throw new Error(`HTTP 429: ${await response.text()}`);
			return response;
		},
	};
	if (session) globalThis.__DSH_FILE_UPLOAD__ = globalThis.__DSH_TRANSPORT__;
}
