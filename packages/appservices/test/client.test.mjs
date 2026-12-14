import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import * as Cordis from "@deepseek-ai/cordis";
import { JSDOM } from "jsdom";
import { appServicesHref, appServicesPanel } from "mtmh-appservices/navigation";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import * as zod from "zod";

const id = "5cfad650-84f2-4d03-8b88-a5a377a35cbd";
const cursor = `2026-12-14T13:21:00.000Z_${id}`;
const title = "Test instance";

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
		count: () => listeners.size,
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

const read = (data, error = null) => ({
	data,
	error,
	isFetching: false,
	isError: !!error,
	isRefetchError: !!error && data !== undefined,
	refetch() {},
});

const command = (run = () => {}) => ({
	run,
	reset() {},
	isPending: false,
	isSuccess: false,
	error: null,
});

test("the built panel follows the host lifetime, restores deep links, and preserves a rejected file draft", async (t) => {
	const detail = appServicesHref({ instance: id, cursor });
	const dom = new JSDOM('<div id="root"></div>', {
		url: `https://gomtm.example${detail}`,
	});
	for (const [key, value] of Object.entries({
		window: dom.window,
		document: dom.window.document,
		location: dom.window.location,
		history: dom.window.history,
		IS_REACT_ACT_ENVIRONMENT: true,
	})) {
		const old = Object.getOwnPropertyDescriptor(globalThis, key);
		Object.defineProperty(globalThis, key, { configurable: true, value });
		t.after(() => {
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
	const denied = signal(false);
	const record = signal(
		read({
			id,
			name: title,
			hostId: "cloudflare",
			createdAt: "2026-12-14T13:21:00Z",
		}),
	);
	const paths = [];
	let stop = 0;
	const host = {
		denied: denied.getSnapshot,
		subscribe: denied.subscribe,
		useList: () => read({ instances: [], next: null }),
		useHosts: () => read({ hosts: [] }),
		useInstance: () =>
			React.useSyncExternalStore(record.subscribe, record.getSnapshot),
		useStatus: () => read({ status: "stopped" }),
		useCreate: () => command(),
		useStart: () => command(),
		useStop: () => command(() => stop++),
		useRemove: (_id, onDeleted) => command(onDeleted),
		useTextFile: (_id, onDeleted) => ({
			async read(path) {
				paths.push(path);
				throw {
					code: paths.length === 1 ? "invalid_text_file" : "file_access_denied",
				};
			},
			write: command(),
			remove: command(onDeleted),
		}),
	};
	const panelFiber = await ctx.plugin(client);
	const root = document.querySelector("#root");
	const renderErrors = [];
	ctx.slots.onEntryError((_name, _entry, error) => renderErrors.push(error));
	const button = (name) =>
		[...document.querySelectorAll("button")].find(
			(node) => node.textContent === name,
		);
	const click = (name) => React.act(async () => button(name).click());
	const change = (selector, type, value) =>
		React.act(async () => {
			const field = document.querySelector(selector);
			Object.getOwnPropertyDescriptor(type.prototype, "value").set.call(
				field,
				value,
			);
			field.dispatchEvent(new window.Event("input", { bubbles: true }));
		});
	const failRecord = (code) =>
		React.act(async () =>
			record.update(read(record.getSnapshot().data, { code })),
		);
	const restore = (href) =>
		React.act(async () => {
			history.pushState(null, "", href);
			window.dispatchEvent(new window.PopStateEvent("popstate"));
		});
	let unmount;
	try {
		await React.act(async () => {
			unmount = ctx.uiRenderer.mount(root);
		});
		assert.equal(root.textContent, "");
		let disposeHost;
		await React.act(async () => {
			disposeHost = ctx.provide("gomtmAppServices", host);
		});
		assert.equal(panelInfo.getSnapshot().activePanelId, appServicesPanel);
		assert.deepEqual(renderErrors, []);
		assert.equal(root.querySelector("h2")?.textContent, title, root.innerHTML);
		assert.equal(button("Start").disabled, true);
		await click("Stop");
		assert.equal(stop, 1);

		await change(
			"#instance-file-path",
			window.HTMLInputElement,
			"/workspace/保留空格.txt ",
		);
		await change(
			"#instance-file-text",
			window.HTMLTextAreaElement,
			"draft\n文字",
		);
		await click("Read file");
		assert.match(
			root.querySelector('[role="alert"]').textContent,
			/only read UTF-8 text files/,
		);
		await click("Read file");
		assert.match(
			root.querySelector('[role="alert"]').textContent,
			/Access to this file path was denied/,
		);
		assert.equal(root.querySelector("textarea").value, "draft\n文字");
		assert.deepEqual(paths, [
			"/workspace/保留空格.txt ",
			"/workspace/保留空格.txt ",
		]);
		await click("Delete file");
		await React.act(async () => {
			const dialog = root.querySelector('[role="dialog"]');
			[...dialog.querySelectorAll("button")]
				.find((node) => node.textContent === "Delete")
				.click();
		});
		assert.equal(root.querySelector("textarea").value, "");

		await failRecord("host_unavailable");
		assert.equal(root.querySelector("h2").textContent, title);
		await failRecord("not_found");
		assert.match(root.textContent, /Item not found/);
		assert.equal(root.querySelector("textarea"), null);
		await React.act(async () => denied.update(true));
		assert.match(
			root.querySelector('[role="alert"]').textContent,
			/Your session changed/,
		);
		assert.ok(button("Back to conversation"));
		await React.act(async () => {
			await disposeHost();
		});
		assert.equal(root.querySelector("main"), null);
		assert.equal(denied.count(), 0);
		await React.act(async () => panelInfo.update({ activePanelId: null }));
		await restore(detail);
		assert.equal(panelInfo.getSnapshot().activePanelId, null);
	} finally {
		await React.act(async () => unmount?.());
		await panelFiber.dispose();
		await rendererFiber.dispose();
		dom.window.close();
	}
});
