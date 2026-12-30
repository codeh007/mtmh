import assert from "node:assert/strict";
import { test } from "node:test";
import { isAttachmentError } from "@deepseek-ai/dsh-attachment";
import { apply } from "../src/host.ts";

const id = "团队/讨论 + 1";
const file = { name: "笔记.txt", bytes: 3, attachmentId: "file:目录/1 + &?#" };
const encode = (text) => new TextEncoder().encode(text);

function message(ref = file, seq = 0) {
	return {
		seq,
		type: "user/message",
		surfaceOp: "append",
		data: {
			source: { kind: "user" },
			content: [{ type: "file", attachment: ref }],
		},
	};
}

function plugin({
	ref = file,
	events = [message(ref)],
	nodes = events.map((event) => event.seq),
	readEvents = async (start, end) => events.slice(start, end),
	open = async () => ({
		id,
		header: { id },
		read: async (seq) => ({ events: [events[seq]] }),
		async [Symbol.asyncDispose]() {},
	}),
	decide = () => ({ kind: "allow" }),
	bail = () => {},
	read = () => [encode("abc")],
} = {}) {
	let tool;
	let route;
	apply({
		tools: {
			register: (entry) => {
				tool = entry;
			},
		},
		connection: {
			fetch: {
				register: (entry) => {
					route = entry;
				},
			},
		},
		remoteAccess: { decide },
		sessionPersistence: { open },
		attachments: { readFileStream: read, isAttachmentError },
		bail,
	});
	return {
		run(args = {}, exec = {}) {
			assert.equal(tool.name, "read_attachment");
			return tool.execute(
				{ name: ref.name, ...args },
				{
					agent: {
						session: { id, header: { id }, surface: { nodes }, readEvents },
					},
					signal: new AbortController().signal,
					...exec,
				},
			);
		},
		fetch(params = {}, init) {
			const query = new URLSearchParams({
				sessionId: id,
				seq: "0",
				name: ref.name,
				attachmentId: ref.attachmentId,
				...params,
			});
			const request = new Request(
				`https://dsh.test/api/session/file?${query}`,
				init,
			);
			assert.equal(route.path, new URL(request.url).pathname);
			assert.ok(route.methods.includes(request.method));
			return route.fetch(request);
		},
	};
}

test("the tool reads only the last 128 visible nodes of a local conversation", async () => {
	const { run } = plugin({ nodes: Array.from({ length: 129 }, (_, i) => i) });
	await assert.rejects(run(), /No matching/);
	assert.equal(
		await plugin().run({}, { parent: { token: Symbol(), host: undefined } }),
		"abc",
	);
	for (const exec of [
		{ parent: { token: Symbol(), host: { id: "remote" } } },
		{ host: {} },
		{ agent: undefined },
		{ agent: { session: { header: { origin: "subagent" } } } },
	]) {
		await assert.rejects(run({}, exec), {
			name: "ToolContextUnavailableError",
		});
	}
});

test("unflushed messages are visible without scanning gaps in the live surface", async () => {
	const { run } = plugin({
		nodes: [0, 10000],
		open: assert.fail,
		async readEvents(start, end) {
			assert.ok(start === 0 || start === 10000);
			assert.equal(end, start + 1);
			return start === 0 ? [] : [message(file, start)];
		},
	});
	assert.equal(await run(), "abc");
});

test("a digest hint can disambiguate same-name files with distinct opaque IDs", async () => {
	const other = { ...file, attachmentId: `sha256:${"b".repeat(64)}` };
	const { run } = plugin({
		events: [message(), message(other, 1), message(other, 2)],
		read: (selected) => [
			encode(selected.attachmentId === other.attachmentId ? "two" : "one"),
		],
	});
	await assert.rejects(run(), /Multiple/);
	await assert.rejects(run({ digest: "BBBBBBBB" }), { name: "ToolArgsError" });
	assert.equal(await run({ digest: "bbbbbbbb" }), "two");
});

test("tools decode split UTF-8 and reject NUL, truncated sequences and excess bytes", async () => {
	const ref = { ...file, name: `${"a".repeat(140)}.txt` };
	const bytes = encode("读");
	const { run } = plugin({
		ref,
		read: () => [bytes.slice(0, 1), bytes.slice(1)],
	});
	assert.equal(await run(), "读");
	for (const data of [encode("a\0b"), Uint8Array.of(1, 2, 0xc3)]) {
		await assert.rejects(plugin({ read: () => [data] }).run(), /UTF-8/);
	}
	const limit = 16 * 1024;
	const exact = { ...file, bytes: limit };
	assert.equal(
		(
			await plugin({
				ref: exact,
				read: () => [encode("x".repeat(limit))],
			}).run()
		).length,
		limit,
	);
	await assert.rejects(
		plugin({ ref: { ...file, bytes: limit + 1 }, read: assert.fail }).run(),
		/16 KiB/,
	);
	await assert.rejects(
		plugin({ read: () => [encode("x".repeat(limit + 1))] }).run(),
	);
});

test("the owner needs session/events access to the requested opaque session", async () => {
	const { fetch } = plugin({
		decide(request) {
			assert.deepEqual(request, {
				principal: { kind: "owner" },
				action: "session/events",
				resources: [{ kind: "session", id }],
			});
			return { kind: "deny" };
		},
		open: assert.fail,
	});
	assert.equal((await fetch()).status, 404);
});

test("only the named file of the exact persisted user append can be served or redirected", async () => {
	const denied = { read: assert.fail, bail: assert.fail };
	for (const params of [
		{ sessionId: "" },
		{ sessionId: "other" },
		{ seq: "-1" },
		{ seq: "0e0" },
		{ seq: "9007199254740992" },
		{ name: "other" },
		{ attachmentId: file.attachmentId.slice(0, -1) },
	])
		assert.equal((await plugin(denied).fetch(params)).status, 404);
	for (const event of [
		message(file, 2),
		{ ...message(), surfaceOp: "replace" },
		{ ...message(), data: { ...message().data, source: { kind: "plugin" } } },
	])
		assert.equal(
			(await plugin({ ...denied, events: [event] }).fetch()).status,
			404,
		);
	for (const change of [
		{ attachmentId: "" },
		{ attachmentId: 42 },
		{ bytes: -1 },
		{ name: "../x" },
	]) {
		const { fetch, run } = plugin({ ...denied, ref: { ...file, ...change } });
		assert.equal((await fetch()).status, 404);
		await assert.rejects(run(), { name: "ToolArgsError" });
	}
});

test("a media extension alone never permits inline data", async () => {
	const ref = { ...file, name: "abc '(录音).mp3" };
	const response = await plugin({ ref }).fetch();
	assert.equal(response.status, 200);
	assert.equal(
		response.headers.get("content-type"),
		"application/octet-stream",
	);
	assert.match(
		response.headers.get("content-disposition"),
		/^attachment;.*filename\*=UTF-8''abc%20%27%28%E5%BD%95%E9%9F%B3%29.mp3/u,
	);
	assert.equal(response.headers.get("x-content-type-options"), "nosniff");
	assert.match(
		response.headers.get("content-security-policy"),
		/sandbox; default-src 'none'/u,
	);
	assert.match(response.headers.get("cache-control"), /no-store/u);
	assert.equal(await response.text(), "abc");
});

test("empty files require a stored object even on HEAD", async () => {
	const ref = { ...file, bytes: 0 };
	const empty = plugin({ ref, read: () => [] });
	assert.equal(await empty.run(), "(Empty file)");
	assert.equal(await (await empty.fetch()).text(), "");
	const missing = plugin({
		ref,
		read() {
			throw Object.assign(new Error(), { code: "ATTACHMENT_NOT_FOUND" });
		},
	});
	for (const method of ["HEAD", "GET"]) {
		assert.equal((await missing.fetch({}, { method })).status, 404);
	}
});

test("a cancelled or aborted download releases the source, even after sniffing", async () => {
	let closed = 0;
	const { fetch } = plugin({
		async *read() {
			try {
				yield encode("abc");
			} finally {
				closed++;
			}
		},
	});
	const response = await fetch();
	await response.body.cancel();
	assert.equal(closed, 1);
	const cancel = new AbortController();
	const pending = await fetch({}, { signal: cancel.signal });
	cancel.abort();
	await assert.rejects(pending.body.getReader().read(), { name: "AbortError" });
	assert.equal(closed, 2);
});

test("HEAD sniffs split media signatures, then closes without reading a large body", async () => {
	let closed = false;
	const bytes = 12 * 1024 * 1024;
	const { fetch } = plugin({
		ref: { ...file, bytes },
		async *read() {
			try {
				yield encode("RI");
				yield encode("FF0000WAVE");
				yield new Uint8Array(512);
				assert.fail("unbounded sniff");
			} finally {
				closed = true;
			}
		},
	});
	const response = await fetch({}, { method: "HEAD" });
	assert.equal(response.body, null);
	assert.equal(response.headers.get("content-type"), "audio/wav");
	assert.equal(response.headers.get("content-length"), String(bytes));
	assert.match(response.headers.get("content-disposition"), /^inline;/u);
	assert.equal(closed, true);
});

test("a single byte range works across chunks, including suffixes and forced downloads", async () => {
	const ref = { ...file, bytes: 16 };
	const { fetch } = plugin({
		ref,
		read: () => [encode("\0\0\0\x10ft"), encode("ypisom0000")],
	});
	const part = await fetch({}, { headers: { range: "bytes=4-7" } });
	assert.equal(part.status, 206);
	assert.equal(part.headers.get("accept-ranges"), "bytes");
	assert.equal(part.headers.get("content-range"), "bytes 4-7/16");
	assert.equal(part.headers.get("content-length"), "4");
	assert.equal(part.headers.get("content-type"), "video/mp4");
	assert.equal(await part.text(), "ftyp");
	const suffix = await fetch(
		{ download: "1" },
		{ headers: { range: "bytes=-8" } },
	);
	assert.match(suffix.headers.get("content-disposition"), /^attachment;/u);
	assert.equal(await suffix.text(), "isom0000");
	for (const range of ["bytes=16-", "bytes=1-0", "bytes=-0", "bytes=0-1,4-5"]) {
		const response = await fetch({}, { headers: { range } });
		assert.equal(response.status, 416);
		assert.equal(response.headers.get("content-range"), "bytes */16");
	}
});

test("external sources keep their own same-origin query and only inherit download=1", async () => {
	const { fetch } = plugin({
		bail(event, session, ref) {
			assert.deepEqual(
				[event, session, ref],
				["attachment-history/source", id, file],
			);
			return "/storage/file?key=123";
		},
		read: assert.fail,
	});
	const response = await fetch(
		{ download: "1", key: "bad" },
		{ method: "HEAD" },
	);
	assert.equal(response.status, 307);
	assert.equal(
		response.headers.get("location"),
		"/storage/file?key=123&download=1",
	);
	for (const source of [
		"https://other.test",
		"//other.test",
		"/\\other.test",
		"/.//other.test",
		"/file#fragment",
	]) {
		const result = await plugin({
			bail: () => source,
			read: assert.fail,
		}).fetch();
		assert.equal(result.status, 404);
	}
});
