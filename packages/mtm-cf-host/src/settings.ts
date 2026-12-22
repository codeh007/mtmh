import { AsyncLocalStorage } from "node:async_hooks";
import type { Context } from "@deepseek-ai/cordis";
import type { EntryOptions } from "@deepseek-ai/cordis-plugin-loader";
import SettingsController from "@deepseek-ai/dsh-api-settings-controller";
import type { ConfigEditor } from "@deepseek-ai/dsh-config-editor";
import CredentialProvider, {
	type CredentialRef,
	normalizeApiKey,
} from "@deepseek-ai/dsh-credentials";
import * as Providers from "@deepseek-ai/dsh-llm-pi-ai";
import SettingsForms, {
	type SettingsDescribeOptions,
} from "@deepseek-ai/dsh-settings";
import type { Environment } from "./boot.ts";

export const browser = new AsyncLocalStorage<string | undefined>();

type SavedSettings<T extends object> = { config: Partial<T>; revision: number };
type Target = Pick<Providers.PiAiProviderProfile, "baseURL" | "api">;
type SavedKey = Target & { value: string };
const credentialPrefix = "credentials:";

class WebSettings extends SettingsController {
	override describe() {
		return { ...super.describe(), hasDocument: false };
	}
}

function sameTarget(route: Target | undefined, target: Target) {
	return (
		!!route && route.baseURL === target.baseURL && route.api === target.api
	);
}

function validateProviders(
	{ providers = {} }: Providers.Options,
	previous: Providers.Options,
) {
	const changed = new Set<string>();
	for (const route of Object.values(previous.providers ?? {})) {
		if (route.apiKeyEnv) changed.add(route.apiKeyEnv);
	}
	for (const [name, route] of Object.entries(providers)) {
		const prior = previous.providers?.[name];
		if (name === "deepseek-account" && !prior)
			throw new Error(
				"deepseek-account is reserved for DeepSeek sign-in. Choose another provider ID.",
			);
		const url = new URL(route.baseURL ?? "");
		if (
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			url.search ||
			url.hash ||
			route.headers
		)
			throw new Error(
				"Use an HTTPS base URL without credentials, query parameters, or header overrides",
			);
		const ref = `${name.toUpperCase().replaceAll("-", "_")}_API_KEY`;
		if (
			!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) ||
			route.apiKeyEnv !== ref
		)
			throw new Error("Enter a provider ID and API key");
		if (sameTarget(prior, route)) changed.delete(ref);
		else changed.add(ref);
	}
	return changed;
}

function revokeKeys(kv: SyncKvStorage, refs: Set<string>) {
	const keys = [];
	for (const [key] of kv.list({ prefix: credentialPrefix })) {
		if (refs.has(key.slice(key.lastIndexOf(":") + 1))) keys.push(key);
	}
	for (const key of keys) kv.delete(key);
}

export function configure(
	storage: DurableObjectStorage,
	{ PROFILE: profile, grant }: Pick<Environment, "PROFILE" | "grant">,
	modules: EntryOptions[],
) {
	const { kv } = storage;
	const base = new Map(
		modules.map(({ id, name, config }) => [
			id,
			{ config: config ?? {}, pin: profile.installed[name] },
		]),
	);
	const key = (id: string) =>
		`settings:${id}:${base.get(id)?.pin?.generation ?? 0}`;
	const saved = <T extends object = Record<string, unknown>>(
		id: string,
	): SavedSettings<T> =>
		kv.get<SavedSettings<T>>(key(id)) ?? { config: {}, revision: 0 };
	const editable = (id: string) => {
		const row = base.get(id);
		if (row?.pin && grant && !grant.manage) return;
		return row?.config;
	};
	function editor(ctx: Context) {
		const entries = () =>
			[...ctx.loader.entries()].filter(({ options }) => editable(options.id));
		let writing = Promise.resolve();
		ctx.provide("configEditor", {
			entries,
			configuration: () =>
				entries().map((entry) => ({
					entry,
					inherited: base.get(entry.options.id)?.config ?? {},
					override: saved(entry.options.id).config,
					inserted: !!base.get(entry.options.id)?.pin,
				})),
			edit(entry, change) {
				const commit = writing.then(async () => {
					const { id, config: previous } = entry.options;
					const inherited = editable(id);
					if (!inherited || !entry.fiber)
						throw new Error(`Inactive configuration entry ${id}`);
					const current = saved(id);
					const config = change(structuredClone(previous ?? {}), inherited);
					if (JSON.stringify(config).length > 64000)
						throw new Error("Configuration too large");
					const changed =
						id === Providers.name
							? validateProviders(config, current.config)
							: undefined;
					const override = base.get(id)?.pin
						? Object.fromEntries(
								Object.entries(config).filter(
									([key, value]) => value !== Reflect.get(inherited, key),
								),
							)
						: config;
					entry.fiber.resolveConfig(config);
					try {
						await entry.update({ config });
						await entry.fiber.await();
						storage.transactionSync(() => {
							if (changed?.size) revokeKeys(kv, changed);
							kv.put(key(id), {
								config: override,
								revision: current.revision + 1,
							});
						});
					} catch (error) {
						await entry.update({ config: previous });
						await entry.fiber.await();
						throw error;
					}
					ctx.emit("app-boot/config-reload");
				});
				writing = commit.catch(() => {});
				return commit;
			},
		} satisfies Pick<ConfigEditor, "entries" | "configuration" | "edit">);
	}

	class Forms extends SettingsForms {
		override describe(options?: SettingsDescribeOptions) {
			return super
				.describe(options)
				.map((view) => ({ ...view, revision: saved(view.ns).revision }));
		}
	}

	const routes = () =>
		saved<Providers.Options>(Providers.name).config.providers ?? {};
	const provider = (ref: CredentialRef) =>
		Object.values(routes()).find((route) => route.apiKeyEnv === ref);
	const address = (ref: CredentialRef) => {
		const owner = browser.getStore();
		return owner && `${credentialPrefix}${owner}:${ref}`;
	};

	class BrowserKeys extends CredentialProvider {
		override async resolve(ref: CredentialRef) {
			const key = address(ref);
			const record = key && kv.get<SavedKey>(key);
			if (record && sameTarget(provider(ref), record))
				return { value: record.value, source: "file" };
			return undefined;
		}

		override async describe(ref: CredentialRef) {
			const stored = await this.resolve(ref);
			return { configured: !!stored, writable: true, source: stored?.source };
		}

		override async set(ref: CredentialRef, value: string) {
			const key = address(ref);
			const checked = normalizeApiKey(value);
			const route = provider(ref);
			if (!key || !route || !checked.ok || value.length > 4096)
				throw new Error(
					"Supply a valid key for a configured provider in this browser",
				);
			kv.put(key, {
				baseURL: route.baseURL,
				api: route.api,
				value: checked.value,
			});
			this.notifyUpdated(ref);
		}

		override async unset(ref: CredentialRef) {
			const key = address(ref);
			if (key) kv.delete(key);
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

	for (const row of modules)
		row.config = { ...row.config, ...saved(row.id).config };
	return {
		adapters: {
			"kv-editor": editor,
			"kv-settings": Forms,
			"web-settings": WebSettings,
			"browser-keys": BrowserKeys,
		},
		matchesTarget(name: string, target: Target): boolean {
			const current = routes();
			return Object.hasOwn(current, name) && sameTarget(current[name], target);
		},
	};
}
