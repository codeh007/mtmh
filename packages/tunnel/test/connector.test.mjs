import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { connect } from "../src/connector.ts";

const id = "a".repeat(32);
const host = `r-${id}.yuepa8.com`;
const headers = [
	["Host", host],
	["Origin", `https://${host}`],
	["Cookie", "session=sample"],
];
const open = {
	t: "open",
	id: "q",
	method: "GET",
	path: "/api/sample?key=1",
	headers,
	ws: false,
};
const ack = { t: "ack", id: "q" };
const end = { t: "end", id: "q" };
async function fixture(t, handler) {
	const server = createServer(handler);
	const edge = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	server.listen(0, "127.0.0.1");
	await Promise.all([once(server, "listening"), once(edge, "listening")]);
	const origin = `http://127.0.0.1:${server.address().port}`;
	const client = new WebSocket(`ws://127.0.0.1:${edge.address().port}`);
	const [peer] = await once(edge, "connection");
	const frames = [];
	const pending = [];
	peer.on("message", (data) => {
		const frame = JSON.parse(data);
		if (pending.length) pending.shift()(frame);
		else frames.push(frame);
	});
	await once(client, "open");
	const stop = connect(client, origin, id);
	t.after(() => {
		stop();
		client.terminate();
		peer.terminate();
		edge.close();
		server.close();
		server.closeAllConnections();
	});
	return {
		server,
		client,
		peer,
		send: (frame) => peer.send(JSON.stringify(frame)),
		read: () =>
			frames.length
				? frames.shift()
				: new Promise((resolve) => pending.push(resolve)),
	};
}
test("HTTP keeps authority, cookies and query, with independent backpressure in both directions", {
	timeout: 4000,
}, async (t) => {
	const bytes = Buffer.alloc(90000, 255);
	const body = [];
	const { read, send } = await fixture(t, (req, res) => {
		assert.equal(req.headers.host, host);
		assert.equal(req.headers.origin, `https://${host}`);
		assert.equal(req.headers.cookie, "session=sample");
		assert.equal(req.url, open.path);
		req.on("data", (chunk) => body.push(chunk));
		res.writeHead(200, { "set-cookie": ["a=one", "b=two"] });
		res.write(bytes);
		req.on("end", () => res.end("!"));
	});
	send({ ...open, method: "POST" });
	const response = await read();
	assert.equal(response.status, 200);
	assert.deepEqual(
		response.headers
			.filter(([n]) => n.toLowerCase() === "set-cookie")
			.map(([, v]) => v),
		["a=one", "b=two"],
	);
	const data = await read();
	assert.equal(data.t, "data");
	send({ t: "data", id: "q", data: "AN4=" });
	assert.deepEqual(await read(), ack);
	send(end);
	send(ack);
	const chunks = [Buffer.from(data.data, "base64")];
	for (;;) {
		const frame = await read();
		if (frame.t === "end") break;
		assert.equal(frame.t, "data");
		chunks.push(Buffer.from(frame.data, "base64"));
		send(ack);
	}
	assert(chunks.every((chunk) => chunk.length <= 49152));
	assert.deepEqual(
		Buffer.concat(chunks),
		Buffer.concat([bytes, Buffer.of(33)]),
	);
	assert.deepEqual(Buffer.concat(body), Buffer.of(0, 222));
});
test("GET requests are ended on the local listener", {
	timeout: 4000,
}, async (t) => {
	const { read, send } = await fixture(t, (req, res) => {
		assert.equal(req.method, "GET");
		res.end("ok");
	});
	send(open);
	assert.equal((await read()).status, 200);
	const data = await read();
	assert.equal(Buffer.from(data.data, "base64").toString(), "ok");
	send(ack);
	assert.deepEqual(await read(), end);
});
test("rejects invalid targets and foreign authorities before opening any socket", {
	timeout: 4000,
}, async (t) => {
	const { read, send, server } = await fixture(t, () => assert.fail());
	server.on("connection", () => assert.fail());
	for (const patch of [
		{ path: "//other" },
		{ path: "/a\\b" },
		{ path: "/a#part" },
		{ path: "/\n" },
		{ method: "CONNECT" },
		{ headers: [] },
		{ headers: [...headers, ["host", host]] },
		{ headers: [["Host", "127.0.0.1"]] },
		{ headers: [...headers, ["bad", "a\r\nb"]] },
	]) {
		send({ ...open, ...patch });
		assert.equal((await read()).t, "close");
	}
	assert.throws(() => connect({}, "http://example.org:80", id));
});
test("forwards a refused native WS handshake as HTTP, never as 101", {
	timeout: 4000,
}, async (t) => {
	const { read, send, server } = await fixture(t);
	server.on("upgrade", (_, socket) =>
		socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 3\r\n\r\nno!"),
	);
	send({ ...open, ws: true });
	assert.equal((await read()).status, 401);
	assert.deepEqual(await read(), { t: "data", data: "bm8h", id: "q" });
	send(ack);
	assert.deepEqual(await read(), end);
});
test("WS waits for local upgrade, relays text and binary and cleans up on disconnect", {
	timeout: 4000,
}, async (t) => {
	const { read, send, server, peer } = await fixture(t);
	const local = new WebSocketServer({ server });
	t.after(() => local.close());
	send({ ...open, ws: true });
	const [ws, req] = await once(local, "connection");
	assert.equal(req.headers.host, host);
	assert.equal(req.headers.origin, `https://${host}`);
	assert.equal(req.headers.cookie, "session=sample");
	assert.equal((await read()).status, 101);
	ws.on("message", (data, binary) => ws.send(data, { binary }));
	for (const [data, binary] of [
		["你好", false],
		["/wA=", true],
	]) {
		const message = { t: "message", id: "q", data, binary };
		send(message);
		assert.deepEqual(await read(), message);
	}
	peer.terminate();
	await once(ws, "close");
});
test("client sends heartbeat and disconnects a silent edge", {
	timeout: 4000,
}, async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const { read, send, client } = await fixture(t);
	send({ t: "ping" });
	assert.deepEqual(await read(), { t: "pong" });
	t.mock.timers.tick(20000);
	assert.deepEqual(await read(), { t: "ping" });
	t.mock.timers.tick(20000);
	await once(client, "close");
});
