import { readFile } from "node:fs/promises";
import { Context } from "@deepseek-ai/cordis";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { expect, it } from "vitest";
import * as zod from "zod";
import type { AccountIdentity } from "../src/session.js";

it("registers the Console launcher when its host services become available", async () => {
	const source = await readFile(
		new URL(import.meta.resolve("mtmh-account/client")),
		"utf8",
	);
	const externals = {
		react: React,
		"react/jsx-runtime": jsx,
		zod,
		"@deepseek-ai/dsh-client-ui-primitives/client": {},
	};
	let entry: { apply: (ctx: Context) => void; inject: string[] } | undefined;
	const loader = {
		load({
			factory,
		}: {
			factory: (
				require: (id: keyof typeof externals) => unknown,
			) => typeof entry;
		}) {
			entry = factory((id) => externals[id]);
		},
	};
	new Function("window", source)({ __ModuleLoader__: loader });
	if (!entry) throw new Error("Account did not register a Web client");
	const ctx = new Context();
	const slots = new Set<string>();
	const state = { phase: "loading", revision: 0 } as const;
	const identity: AccountIdentity = {
		getSnapshot: () => state,
		subscribe: () => () => {},
		refresh: async () => undefined,
		profileChanged: async () => undefined,
		signOut: async () => {},
	};
	ctx.provide("slots", {
		inject: (_name: string, mount: () => () => void) => mount(),
		register: ({ name }: { name: string }) => {
			slots.add(name);
			return () => slots.delete(name);
		},
	});
	ctx.provide("layout", {});
	ctx.provide("locale", { register: () => () => {} });
	const fiber = await ctx.plugin(entry as Parameters<Context["plugin"]>[0]);
	try {
		ctx.provide("gomtmIdentity", identity);
		ctx.provide("gomtmAccountNavigation", {});
		await expect.poll(() => slots.has("settings.launcher")).toBe(true);
	} finally {
		await fiber.dispose();
	}
});
