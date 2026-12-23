import { AsyncLocalStorage } from "node:async_hooks";
import type { Context, FiberState } from "@deepseek-ai/cordis";
import CredentialProvider, {
	type CredentialRef,
	normalizeApiKey,
} from "@deepseek-ai/dsh-credentials";
import {
	type Options,
	type PiAiProviderProfile,
	supportedProtocols,
} from "@deepseek-ai/dsh-llm-pi-ai";
import type {} from "./platform.ts";

export const browser = new AsyncLocalStorage<string | undefined>();
export const providerPlugin = "@deepseek-ai/dsh-llm-pi-ai";

type Target = Pick<PiAiProviderProfile, "baseURL" | "api">;
type SavedKey = Target & { value: string };
const credentialPrefix = "credentials:";
const providerApis = new Set(supportedProtocols());
const active: FiberState.ACTIVE = 2;

function sameTarget(route: Target | undefined, target: Target) {
	return (
		!!route && route.baseURL === target.baseURL && route.api === target.api
	);
}

export function validateProviders(
	{ providers = {} }: Options,
	previous: Options,
) {
	const changed = new Set<string>();
	for (const { apiKeyEnv } of Object.values(previous.providers ?? {})) {
		if (apiKeyEnv) changed.add(apiKeyEnv);
	}
	if (!providers || typeof providers !== "object" || Array.isArray(providers)) {
		throw new Error("Providers must be keyed by provider ID");
	}
	for (const [name, route] of Object.entries(providers)) {
		const prior = previous.providers?.[name];
		if (name === "deepseek-account" && !prior) {
			throw new Error(
				"deepseek-account is reserved for DeepSeek sign-in. Choose another provider ID.",
			);
		}
		const url =
			typeof route?.baseURL === "string" ? URL.parse(route.baseURL) : null;
		if (
			url?.protocol !== "https:" ||
			url.username ||
			url.password ||
			/[?#]/.test(url.href) ||
			route.headers ||
			"apiKey" in route
		) {
			throw new Error(
				"Use an HTTPS base URL without credentials, query parameters, or header overrides",
			);
		}
		if (
			!route.api ||
			!providerApis.has(route.api) ||
			(route.transport !== undefined && route.transport !== "sse")
		) {
			throw new Error("Use a supported HTTP model API with SSE transport");
		}
		const ref = `${name.toUpperCase().replaceAll("-", "_")}_API_KEY`;
		if (
			!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) ||
			route.apiKeyEnv !== ref
		) {
			throw new Error("Enter a provider ID and API key");
		}
		if (sameTarget(prior, route)) changed.delete(ref);
		else changed.add(ref);
	}
	return changed;
}

export function revokeKeys(kv: SyncKvStorage, refs: ReadonlySet<string>) {
	if (!refs.size) return;
	const keys = [];
	for (const [key] of kv.list({ prefix: credentialPrefix })) {
		if (refs.has(key.slice(key.lastIndexOf(":") + 1))) keys.push(key);
	}
	for (const key of keys) kv.delete(key);
}

function address(ref: CredentialRef) {
	const owner = browser.getStore();
	return owner && `${credentialPrefix}${owner}:${ref}`;
}

export default class BrowserKeys extends CredentialProvider {
	static inject = ["loader", "durableObject", "workerManifest"];
	private readonly catalogId?: string;

	constructor(ctx: Context) {
		super(ctx);
		const rows = ctx.workerManifest.filter(({ disabled }) => disabled !== true);
		const catalogs = rows.filter(({ name }) => name === providerPlugin);
		if (
			catalogs.length > 1 ||
			rows.some(({ name }) => name === `${providerPlugin}/provider`)
		) {
			throw new Error("Only one model catalog can own browser credentials");
		}
		const catalog = catalogs[0];
		validateProviders(catalog?.config ?? {}, {});
		this.catalogId = catalog?.id;
	}

	private targetFor(ref: CredentialRef) {
		if (!this.catalogId) return undefined;
		const entry = this.ctx.loader.store.include?.subtree?.store[this.catalogId];
		if (entry?.fiber?.state !== active || entry.options.name !== providerPlugin)
			return undefined;
		const config: Options = entry.options.config ?? {};
		return Object.values(config.providers ?? {}).find(
			(route) => route.apiKeyEnv === ref,
		);
	}

	override async resolve(ref: CredentialRef, target?: Target) {
		const key = address(ref);
		const record = key && this.ctx.durableObject.storage.kv.get<SavedKey>(key);
		if (
			record &&
			sameTarget(target, record) &&
			sameTarget(this.targetFor(ref), record)
		) {
			return { value: record.value, source: "file" };
		}
		return undefined;
	}

	override async describe(ref: CredentialRef) {
		const stored = await this.resolve(ref, this.targetFor(ref));
		return {
			configured: !!stored,
			writable: !!browser.getStore(),
			source: stored?.source,
		};
	}

	override async set(ref: CredentialRef, value: string) {
		const key = address(ref);
		const route = this.targetFor(ref);
		const checked = value.length <= 4096 ? normalizeApiKey(value) : undefined;
		if (!key || !route || !checked?.ok) {
			throw new Error(
				"Supply a valid key for a configured provider in this browser",
			);
		}
		this.ctx.durableObject.storage.kv.put(key, {
			baseURL: route.baseURL,
			api: route.api,
			value: checked.value,
		} satisfies SavedKey);
		this.notifyUpdated(ref);
	}

	override async unset(ref: CredentialRef) {
		const key = address(ref);
		if (key && this.ctx.durableObject.storage.kv.delete(key))
			this.notifyUpdated(ref);
	}

	override async readRecord() {
		return undefined;
	}

	override async describeRecord() {
		return { configured: false, writable: false };
	}

	override async listRecords() {
		return [];
	}

	override async modifyRecord(): Promise<never> {
		throw new Error("Browser credentials support API key references only");
	}

	override async deleteRecord() {}
}
