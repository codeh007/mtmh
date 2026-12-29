import type { Context, Volatile } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/cordis-plugin-loader";
import type {} from "@deepseek-ai/dsh-app-boot";
import type {} from "@deepseek-ai/dsh-cmdline";
import type {} from "@deepseek-ai/dsh-settings";
import {
	Remote,
	RemoteError,
	TypertRemoteService,
} from "@deepseek-ai/dsh-typert-protocol";
import z from "@deepseek-ai/schemastery";
import { installTools } from "./agent.ts";
import { control } from "./control.ts";
import { checkRepository, createPool } from "./pool.ts";
import { defaults, type RunnerConfig } from "./types.js";

declare module "@deepseek-ai/cordis" {
	interface Context {
		ghRunners: Runners;
	}
}

type Config = { [K in keyof RunnerConfig]: Volatile<RunnerConfig[K]> };
const entry = "mtmh-gh-runner";

function owner(ctx: Context) {
	if (ctx.invocation?.peer.principal.kind !== "owner")
		throw new RemoteError(
			"gateway/bad-request",
			"Only the Host owner may manage runners.",
			{},
		);
}

export default class Runners extends TypertRemoteService {
	static inject = ["profileContext", "settings", "appReady"];
	static Config: z<Partial<RunnerConfig>, Config> = z.object({
		repository: z.string().default(defaults.repository).volatile(),
		enabled: z.boolean().default(defaults.enabled).volatile(),
		concurrency: z.number().default(defaults.concurrency).volatile(),
		labels: z.string().default(defaults.labels).volatile(),
		groupId: z.number().default(defaults.groupId).volatile(),
		agentAccess: z
			.union(["off", "read", "manage"])
			.default(defaults.agentAccess)
			.volatile(),
		agentLimit: z.number().default(defaults.agentLimit).volatile(),
	});
	private readonly service: ReturnType<typeof control>;

	constructor(ctx: Context, config: Config) {
		super(ctx, "ghRunners");
		const pool = createPool(ctx.profileContext.dir, (state) =>
			this.service.publish(state),
		);
		let refresh: (() => void) | undefined;
		const apply = () => {
			const row = ctx.settings.describe().find(({ ns }) => ns === entry);
			if (!row || row.revision === this.service.read().revision) return;
			this.service.configure(
				{
					repository: config.repository.get(),
					enabled: config.enabled.get(),
					concurrency: config.concurrency.get(),
					labels: config.labels.get(),
					groupId: config.groupId.get(),
					agentAccess: config.agentAccess.get(),
					agentLimit: config.agentLimit.get(),
				},
				row.revision,
			);
			refresh?.();
		};
		this.service = control({
			check: checkRepository,
			update: pool.update,
			async persist(patch, revision) {
				try {
					await ctx.settings.update(entry, patch, revision);
				} catch {
					throw new Error(
						"Could not save runner settings. Check for profile changes and try again.",
					);
				}
				apply();
			},
		});
		ctx.effect(() => ctx.settings.configure({ auto: false }, ctx.fiber));
		ctx.effect(() => {
			const cancel = ctx.appReady?.onReady(() => {
				apply();
				ctx.on("loader/volatile-update", apply);
				ctx.inject(["tools", "agents"], (scope) => {
					refresh = installTools(scope, this.service.read, this.service.save);
					scope.effect(() => () => {
						refresh = undefined;
					});
				});
			});
			return async () => {
				cancel?.();
				this.service.close();
				await pool.close();
			};
		});
	}

	@Remote({ mode: "stream" })
	watch(signal: AbortSignal) {
		owner(this.ctx);
		return this.service.watch(signal);
	}

	@Remote
	async check(repository: string, signal: AbortSignal) {
		owner(this.ctx);
		try {
			return await checkRepository(repository, signal);
		} catch (error) {
			throw new RemoteError(
				"gateway/bad-request",
				(error as Error).message,
				{},
			);
		}
	}

	@Remote
	async save(patch: Partial<RunnerConfig>, revision: number) {
		owner(this.ctx);
		try {
			return await this.service.save(patch, revision);
		} catch (error) {
			throw new RemoteError(
				"gateway/bad-request",
				(error as Error).message,
				{},
			);
		}
	}
}
