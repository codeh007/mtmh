import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as tick } from "node:timers/promises";
import * as Cordis from "@deepseek-ai/cordis";
import { JSDOM } from "jsdom";
import { appServicesHref, appServicesPanel } from "mtmh-appservices/navigation";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as zod from "zod";

const id = "5cfad650-84f2-4d03-8b88-a5a377a35cbd";
const cursor = `2026-12-14T13:21:00.000Z_${id}`;
const title = "Test instance";
const record = {
	id,
	name: title,
	hostId: "cloudflare",
	createdAt: "2026-12-14T13:21:00Z",
};
const instances = "/api/appservices/instances";
const detail = `${instances}/${id}`;
const hosts = "/api/appservices/hosts";
const done = () => new Response(null, { status: 204 });

async function load(specifier, externals) {
	const source = await readFile(
		new URL(import.meta.resolve(specifier)),
		"utf8",
	);
	let entry;
	window.__ModuleLoader__ = {
		load({ factory }) {
			entry = factory((name) => {
				assert.ok(Object.hasOwn(externals, name), `Missing ${name}`);
				return externals[name];
			});
		},
	};
	new Function(source)();
	return entry;
}

function signal(initial) {
	const listeners = new Set();
	let value = initial;
	return {
		getSnapshot: () => value,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		update(next) {
			value = next;
			for (const listener of listeners) listener();
		},
	};
}

const native = {
	Button: ({ variant: _variant, ...props }) => jsx.jsx("button", props),
	Input: (props) => jsx.jsx("input", props),
	Modal: ({ title, description, children, footer }) =>
		jsx.jsxs("section", {
			role: "dialog",
			"aria-label": title,
			children: [description, children, footer],
		}),
};

async function mount(t, view = { instance: id, cursor }) {
	const dom = new JSDOM('<div id="root"></div>', {
		url: `https://gomtm.example${appServicesHref(view)}`,
	});
	const cleanup = [];
	for (const [key, value] of Object.entries({
		window: dom.window,
		document: dom.window.document,
		location: dom.window.location,
		history: dom.window.history,
		IS_REACT_ACT_ENVIRONMENT: true,
	})) {
		const old = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { configurable: true, value });
		cleanup.push(() => {
			if (old) Object.defineProperty(globalThis, key, old);
			else Reflect.deleteProperty(globalThis, key);
		});
	}
	const externals = { react: React, "react/jsx-runtime": jsx };
	const renderer = await load("@deepseek-ai/dsh-client-ui-renderer/client", {
		...externals,
		"@deepseek-ai/dsh-client-ui-slots/client": await load(
			"@deepseek-ai/dsh-client-ui-slots/client",
			{},
		),
		"@deepseek-ai/cordis": Cordis,
		"react-dom": await import("react-dom"),
		"react-dom/client": await import("react-dom/client"),
	});
	const client = await load("mtmh-appservices/client", {
		...externals,
		"@deepseek-ai/dsh-client-ui-primitives/client": native,
		zod,
	});
	const ctx = new Cordis.Context();
	ctx.provide("modules", {
		subscribeModules: () => () => {},
		activeRecords: () => [],
	});
	const rendererFiber = await ctx.plugin(renderer);
	ctx.slots.installScope("session", { current: signal(undefined) });
	const messages = new Map();
	const locale = {
		getSnapshot: () => ({ active: "en", revision: 0 }),
		subscribe: () => () => {},
		register(ns, translations) {
			messages.set(ns, translations);
			return () => messages.delete(ns);
		},
		bind: (ns) => (key, args) =>
			messages.get(ns).en[key].replace(/\{(\w+)\}/g, (_, name) => args?.[name]),
	};
	ctx.provide("locale", locale);
	ctx.slots.installLocale(locale);
	const panelInfo = signal({ activePanelId: null });
	ctx.provide("layout", {
		panelInfo,
		selectPanel: (activePanelId) => panelInfo.update({ activePanelId }),
	});
	ctx.slots.register(
		{ name: "root", children: { main: { kind: "keyed", scope: "root" } } },
		({ renderSlot }) => {
			const { activePanelId } = React.useSyncExternalStore(
				panelInfo.subscribe,
				panelInfo.getSnapshot,
			);
			return activePanelId
				? renderSlot("main", {}, { entryKey: activePanelId })
				: null;
		},
	);
	const panelFiber = ctx.plugin(client);
	const root = document.querySelector("#root");
	const renderErrors = [];
	ctx.slots.onEntryError((_name, _entry, error) => renderErrors.push(error));
	const button = (name, scope = root) =>
		[...scope.querySelectorAll("button")].find(
			(node) => node.textContent === name,
		);
	let unmount;
	t.after(async () => {
		await React.act(async () => unmount?.());
		await panelFiber.dispose();
		await rendererFiber.dispose();
		dom.window.close();
		for (const restore of cleanup) restore();
		assert.deepEqual(renderErrors, []);
	});
	await React.act(async () => {
		unmount = ctx.uiRenderer.mount(root);
	});
	assert.equal(root.textContent, "");
	return {
		root,
		button,
		click: (name, scope) => React.act(async () => button(name, scope).click()),
		change: (selector, value) =>
			React.act(async () => {
				const field = root.querySelector(selector);
				Object.getOwnPropertyDescriptor(
					Object.getPrototypeOf(field),
					"value",
				).set.call(field, value);
				field.dispatchEvent(new window.Event("input", { bubbles: true }));
			}),
		async wait(pattern) {
			const timeout = AbortSignal.timeout(1000);
			while (!pattern.test(root.textContent) && !timeout.aborted) {
				await React.act(async () => {
					await tick();
				});
			}
			assert.match(root.textContent, pattern);
		},
		async grant(fetch) {
			const grant = new AbortController();
			let remove;
			await React.act(async () => {
				remove = ctx.provide("gomtmSession", { fetch, signal: grant.signal });
				await panelFiber.await();
			});
			assert.equal(panelInfo.getSnapshot().activePanelId, appServicesPanel);
			return {
				abort: () => React.act(async () => grant.abort()),
				remove: () => React.act(async () => remove()),
				signal: grant.signal,
			};
		},
		async unload() {
			await React.act(async () => panelFiber.dispose());
			assert.equal(root.querySelector("main"), null);
			await React.act(async () => {
				panelInfo.update({ activePanelId: null });
				window.dispatchEvent(new window.PopStateEvent("popstate"));
			});
			assert.equal(panelInfo.getSnapshot().activePanelId, null);
		},
	};
}

test("file requests preserve path and UTF-8 bytes; invalid text and denied paths keep the draft", async (t) => {
	const { grant, root, button, change, click, wait } = await mount(t);
	const path = "/workspace/空格 &+.txt ";
	const files = [];
	let status = "ready";
	await grant(async (url, init) => {
		if (url === detail) return Response.json(record);
		if (url === hosts) return Response.json({ hosts: [] });
		if (url === `${detail}/status`) return Response.json({ status });
		const request = new Request(new URL(url, location.href), init);
		files.push(request);
		if (request.method !== "GET") return done();
		if (files.length === 1) return new Response(Uint8Array.of(255));
		if (files.length === 2)
			return Response.json({ code: "file_access_denied" }, { status: 403 });
		if (status === "stopped")
			return Response.json({ code: "instance_stopped" }, { status: 409 });
		return new Response("read\n文本");
	});
	await wait(/Status: Ready/);
	assert.equal(button("Start").disabled, true);
	await change("#instance-file-path", path);
	await change("textarea", "draft\n文字");
	await click("Read file");
	await wait(/only read UTF-8 text files/);
	await click("Read file");
	await wait(/Access to this file path was denied/);
	assert.equal(root.querySelector("textarea").value, "draft\n文字");
	await click("Write file");
	await wait(/Wrote \//);
	assert.equal(
		files[2].headers.get("content-type"),
		"application/octet-stream",
	);
	assert.equal(await files[2].text(), "draft\n文字");
	await click("Read file");
	await wait(/Read \//);
	assert.equal(root.querySelector("textarea").value, "read\n文本");
	await click("Delete file");
	await click("Delete", root.querySelector('[role="dialog"]'));
	await wait(/Deleted \//);
	assert.equal(root.querySelector("textarea").value, "");
	assert.deepEqual(
		files.map(({ method }) => method),
		["GET", "GET", "PUT", "GET", "DELETE"],
	);
	for (const file of files) {
		const url = new URL(file.url);
		assert.equal(url.pathname, `${detail}/files`);
		assert.equal(url.searchParams.get("path"), path);
	}
	status = "stopped";
	await click("Read file");
	await wait(/Status: Stopped/);
});

test("create and delete refresh the list; lifecycle retry refreshes status and notices disabled hosts", async (t) => {
	const { grant, root, button, change, click, wait } = await mount(t, {
		cursor,
	});
	const hostsList = [{ id: "cloudflare" }];
	const actions = [];
	let created;
	let status = "stopped";
	await grant(async (url, init) => {
		const method = init.method ?? "GET";
		if (url === hosts) return Response.json({ hosts: hostsList });
		if (url === `${instances}?cursor=${encodeURIComponent(cursor)}`)
			return Response.json({ instances: [], next: null });
		if (url === instances && method === "POST") {
			created = new Request(new URL(url, location.href), init);
			return Response.json(record, { status: 201 });
		}
		if (url === instances) return Response.json({ instances: [], next: null });
		if (url === detail && method === "GET") return Response.json(record);
		if (url === `${detail}/status`) return Response.json({ status });
		actions.push(`${method} ${url}`);
		if (url === detail)
			return Response.json({ code: "not_found" }, { status: 404 });
		if (actions.length === 1)
			return Response.json(
				{ code: "lifecycle_outcome_unknown" },
				{ status: 503 },
			);
		if (actions.length === 4) {
			hostsList.length = 0;
			return Response.json({ code: "host_unavailable" }, { status: 409 });
		}
		status = url.endsWith("/start") ? "ready" : "stopped";
		return done();
	});
	await wait(/No instance records/);
	await change("#instance-name", ` ${title} `);
	await click("Create instance");
	await wait(/Status: Stopped/);
	assert.equal(created.headers.get("content-type"), "application/json");
	assert.deepEqual(await created.json(), { name: title, hostId: "cloudflare" });
	assert.equal(location.search, `?panel=appservices&instance=${id}`);
	await click("Start");
	await wait(/outcome is unknown/);
	await click("Retry");
	await wait(/Status: Ready/);
	await click("Stop");
	await wait(/Status: Stopped/);
	await click("Start");
	await wait(/No available hosts/);
	assert.equal(button("Start").disabled, true);
	await click("Delete");
	await click("Delete", root.querySelector('[role="dialog"]'));
	await wait(/No instance records/);
	assert.equal(location.search, "?panel=appservices");
	assert.deepEqual(
		actions,
		["start", "start", "stop", "start"]
			.map((action) => `POST ${detail}/${action}`)
			.concat(`DELETE ${detail}`),
	);
});

test("stopping while the initial status is loading discards the pre-stop response", async (t) => {
	const { grant, wait, click } = await mount(t);
	const old = Promise.withResolvers();
	let reading;
	await grant(async (url, { signal }) => {
		if (url === detail) return Response.json(record);
		if (url === hosts) return Response.json({ hosts: [] });
		if (url === `${detail}/stop`) return done();
		if (reading) return Response.json({ status: "stopped" });
		reading = signal;
		return old.promise;
	});
	await wait(/No available hosts/);
	await click("Stop");
	await wait(/stop request completed/);
	old.resolve(Response.json({ status: "ready" }));
	assert.ok(reading.aborted);
	await wait(/Status: Stopped/);
});

test("refresh retains a record on transient failure but hides a forbidden or missing instance", async (t) => {
	const { grant, root, wait, click } = await mount(t);
	let response = Response.json(record);
	await grant(async (url) => {
		if (url === hosts) return Response.json({ hosts: [] });
		if (url === `${detail}/status`) return Response.json({ status: "stopped" });
		return response;
	});
	await wait(/Status: Stopped/);
	response = Response.json({ code: "identity_unavailable" }, { status: 503 });
	await React.act(async () => {
		window.dispatchEvent(new window.Event("visibilitychange"));
	});
	await wait(/identity service is unavailable/);
	assert.equal(root.querySelector("h2").textContent, title);
	response = new Response(null, { status: 403 });
	await click("Retry");
	await wait(/request could not be completed/);
	assert.ok(!root.querySelector("textarea"));
	response = Response.json({ code: "not_found" }, { status: 404 });
	await click("Retry");
	await wait(/Item not found/);
	assert.ok(!root.querySelector("textarea"));
});

test("revoking a grant and unloading the plugin cancel pending work without sharing the next account", async (t) => {
	const { grant, root, wait, click, unload } = await mount(t);
	let reading;
	const late = Promise.withResolvers();
	const first = await grant(async (url, { signal }) => {
		if (url === detail) return Response.json(record);
		if (url === hosts) return Response.json({ hosts: [] });
		reading = signal;
		return late.promise;
	});
	await wait(/Test instance/);
	await first.abort();
	assert.ok(reading.aborted);
	assert.match(root.textContent, /Your session changed/);
	assert.doesNotMatch(root.textContent, /Test instance/);
	await first.remove();
	assert.equal(root.querySelector("main"), null);
	const pending = Promise.withResolvers();
	let writing;
	const second = await grant(async (url, { signal }) => {
		if (url === detail)
			return Response.json({ ...record, name: "Second account" });
		if (url === hosts) return Response.json({ hosts: [] });
		if (url === `${detail}/status`) return Response.json({ status: "ready" });
		writing = signal;
		return pending.promise;
	});
	late.resolve(Response.json({ status: "stopped" }));
	await wait(/Status: Ready/);
	assert.equal(root.querySelector("h2").textContent, "Second account");
	await click("Stop");
	await unload();
	assert.ok(writing.aborted);
	assert.equal(second.signal.aborted, false);
	pending.resolve(done());
});
