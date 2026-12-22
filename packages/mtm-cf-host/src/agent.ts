import { createHash } from "node:crypto";
import { Service } from "@deepseek-ai/cordis";
import type { Agent } from "@deepseek-ai/dsh-agent";
import SessionController, {
	type SessionCreateRequest,
	type SessionPromptRequest,
	type SessionRequestId,
	type SessionSelectModelRequest,
	type SessionUpdateQueueRequest,
} from "@deepseek-ai/dsh-api-session-controller";
import type { MessageId } from "@deepseek-ai/dsh-llm";
import type { SessionId } from "@deepseek-ai/dsh-session";
import { RemoteError } from "@deepseek-ai/dsh-typert-protocol";
import { browser } from "./settings.ts";

function browserTag() {
	const id = browser.getStore();
	return id && createHash("sha256").update(id).digest("hex");
}

function browserMismatch() {
	return new RemoteError(
		"session/agent-busy",
		"Use the browser that submitted this work, or wait until the session is idle and the queue is empty.",
		{ reason: "BROWSER_MISMATCH" },
	);
}

async function accepted(agent: Agent, requestId: SessionRequestId) {
	const { session } = agent;
	const seen = new Set<MessageId>();
	for (const event of await session.readEvents()) {
		if (event.type !== "agent/inbox/spliced" && event.type !== "user/message")
			continue;
		const messages =
			event.type === "agent/inbox/spliced" ? event.data.inserted : [event.data];
		for (const { id, source } of messages) {
			if (seen.has(id)) continue;
			seen.add(id);
			if (!session.isOwnSeq(event.seq)) continue;
			if (
				(source.kind === "user" || source.kind === "retry") &&
				"rpcId" in source &&
				source.rpcId === requestId
			)
				return true;
		}
	}
	return false;
}

function pending({ inbox }: Agent) {
	return inbox.nextTurn.length > 0 || inbox.nextStep.length > 0;
}

export function sharedSessions({ kv }: DurableObjectStorage) {
	const key = (agent: Agent) => `inbox-owner:${agent.id}`;

	return class SharedSessions extends SessionController {
		private readonly owners = new WeakMap<
			Agent,
			{ tag: string; admissions: number }
		>();

		protected override [Service.init]() {
			this.ctx.on("agent/inbox/inserted", ({ agent }) => {
				const owner = this.owners.get(agent);
				if (owner) kv.put(key(agent), owner.tag);
			});
			const release = ({ agent }: { agent: Agent }) => {
				if (agent.status === "idle" && !pending(agent)) kv.delete(key(agent));
			};
			this.ctx.on("agent/status", release);
			this.ctx.on("agent/inbox/discarded", release);
			this.ctx.on("agent/pre-step", ({ agent }, next) => {
				const owner = this.owners.get(agent);
				if (!owner || owner.tag !== browserTag()) throw browserMismatch();
				return next();
			});
			return super[Service.init]();
		}

		override create(request: SessionCreateRequest) {
			return super.create({
				...request,
				workspaceId:
					request.workspaceId ?? this.ctx.workspaceRegistry.list()[0].id,
			});
		}

		override prompt(request: SessionPromptRequest, signal: AbortSignal) {
			return this.admit(
				request.sessionId,
				() => super.prompt(request, signal),
				{ prompt: request },
			);
		}

		override selectModel(request: SessionSelectModelRequest) {
			return this.admit(request.sessionId, () => super.selectModel(request));
		}

		override updateQueue(request: SessionUpdateQueueRequest) {
			return this.admit(request.sessionId, () => super.updateQueue(request), {
				queue: request,
			});
		}

		private async admit<T>(
			sessionId: SessionId,
			apply: () => Promise<T>,
			{
				prompt,
				queue,
			}: {
				prompt?: SessionPromptRequest;
				queue?: SessionUpdateQueueRequest;
			} = {},
		) {
			const result = await this.resolveAgent(sessionId);
			if ("error" in result) {
				if (queue && result.error.code === "session/not-found")
					throw new RemoteError(
						"session/queue-item-not-found",
						"Queued item is no longer pending",
						{
							itemId: queue.itemId,
						},
					);
				throw result.error;
			}
			const { agent } = result;
			const tag = browserTag();
			const idle = agent.status === "idle";
			let owner = this.owners.get(agent);
			if (idle && !owner?.admissions) {
				const current = pending(agent) ? kv.get<string>(key(agent)) : tag;
				owner = current ? { tag: current, admissions: 0 } : undefined;
				if (owner) this.owners.set(agent, owner);
				else this.owners.delete(agent);
			}
			if (idle && !owner?.admissions && queue?.action.kind === "remove")
				return apply();
			const replay = async () =>
				prompt &&
				(await accepted(agent, prompt.requestId)) &&
				this.ctx.agents.get(agent.id) === agent;
			if (!owner || owner.tag !== tag) {
				if (await replay()) return apply();
				throw browserMismatch();
			}
			owner.admissions++;
			try {
				if (prompt) {
					const { provider = "", model = "" } = agent.model.current() ?? {};
					if (
						!(await this.ctx.llm.isModelInCatalog(provider, model)) &&
						!(await replay())
					) {
						throw new RemoteError(
							"session/model-unavailable",
							"Configure a provider in Settings → Models and select a model before sending.",
							{ provider, model },
						);
					}
				}
				return await apply();
			} finally {
				owner.admissions--;
			}
		}
	};
}
