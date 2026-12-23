{
	const windowId = crypto.randomUUID();
	const view = globalThis.__MTM_WORKBENCH_VIEW__;
	let refreshing = false;
	function refresh() {
		if (refreshing) return;
		refreshing = true;
		location.replace("/harness");
	}
	let mux;
	const transport = {
		createWebSocket(href) {
			const url = new URL(href);
			if (url.host === location.host && url.pathname === "/api/remote.mux") {
				url.searchParams.set("windowId", windowId);
				url.searchParams.set("view", view);
				mux = new WebSocket(url);
				mux.addEventListener("close", ({ code }) => {
					if (code === 1008) refresh();
				});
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
			headers.set("x-mtm-view", view);
			const peer = mux?.readyState === WebSocket.OPEN ? mux : undefined;
			const response = await fetch(input, { ...init, headers });
			if (response.status === 401 || response.headers.has("x-mtm-reload"))
				refresh();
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
