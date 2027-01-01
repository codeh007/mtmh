import type { IncomingMessage } from "node:http";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-host-webserver";
import {
	MarketIndexError,
	parseMarketIndex,
} from "@deepseek-ai/dsh-plugin-market-index";
import { defineDomain, domainTable } from "@deepseek-ai/dsh-storage-domain";
import { z } from "zod";
import { checkSize, IndexTooLarge, snapshot } from "./catalog.js";
import {
	type Command,
	indexPath,
	managePath,
	maxIndexBytes,
	type State,
} from "./protocol.js";

export const name = "mtmh-plugin-index";
export const inject = ["webServer", "storageDomain"];
const revision = z.int().nonnegative();
const record = z.strictObject({
	revision,
	draft: z.string(),
	locked: z.boolean(),
	published: z.int().positive().nullable(),
	snapshot: z.string().nullable(),
});
type Publication = z.infer<typeof record>;
type Mutation =
	| Command
	| { action: "restore"; revision: 0; backup: Omit<Publication, "locked"> };
const command = z.discriminatedUnion("action", [
	z.strictObject({ action: z.literal("save"), revision, draft: z.string() }),
	z.strictObject({
		action: z.enum(["publish", "withdraw", "lock", "unlock"]),
		revision,
	}),
	z.strictObject({
		action: z.literal("restore"),
		revision: z.literal(0),
		backup: record
			.omit({ locked: true })
			.extend({ revision: z.int().positive().lt(Number.MAX_SAFE_INTEGER) }),
	}),
]);
const spec = defineDomain({
	name: "mtmh_plugin_index",
	version: 1,
	tables: { indexes: domainTable<string, Publication>(record) },
});
const headers = {
	"content-type": "application/json; charset=utf-8",
	"cache-control": "no-store",
	"x-content-type-options": "nosniff",
};

class Rejected extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

async function readCommand(req: IncomingMessage): Promise<Mutation> {
	if (
		req.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !==
		"application/json"
	) {
		throw new Rejected(415, "Expected JSON.");
	}
	const decoder = new TextDecoder("utf-8", { fatal: true });
	let text = "";
	let size = 0;
	try {
		for await (const chunk of req) {
			size += chunk.byteLength;
			if (size > 2 * 6 * maxIndexBytes + 256) throw new IndexTooLarge();
			text += decoder.decode(chunk, { stream: true });
		}
		const parsed = command.safeParse(JSON.parse(text + decoder.decode()));
		if (parsed.success) return parsed.data;
	} catch (error) {
		if (error instanceof IndexTooLarge) throw error;
	}
	throw new Rejected(400, "Invalid command.");
}

function change(
	current: Publication,
	input: Mutation,
	url: string,
): Publication {
	if (input.revision !== current.revision)
		throw new Rejected(409, "The index has changed.");
	if (current.locked && input.action !== "unlock")
		throw new Rejected(403, "Management is locked.");
	const normalize = (text: string) =>
		snapshot(parseMarketIndex(JSON.parse(text), url));
	const next = { ...current, revision: current.revision + 1 };
	switch (input.action) {
		case "restore": {
			const { draft, published, revision, snapshot: live } = input.backup;
			checkSize(draft);
			if (live !== null) checkSize(live);
			if (
				(published === null) !== (live === null) ||
				(published !== null && published > revision) ||
				(live !== null && normalize(live) !== live)
			)
				throw new Rejected(
					422,
					"Inconsistent backup or invalid public snapshot.",
				);
			return { ...input.backup, locked: true };
		}
		case "save":
			checkSize(input.draft);
			return { ...next, draft: input.draft };
		case "publish":
			return {
				...next,
				published: next.revision,
				snapshot: normalize(current.draft),
			};
		case "withdraw":
			return { ...next, published: null, snapshot: null };
		case "lock":
		case "unlock":
			return { ...next, locked: input.action === "lock" };
	}
}

export async function apply(ctx: Context) {
	const lifetime = ctx.fiber.signal;
	const domain = await ctx.storageDomain.open(spec);
	ctx.effect(() => () => domain.close());
	const indexes = domain.table("indexes");
	if (!indexes.get("team")) {
		await indexes.put("team", {
			revision: 0,
			draft: "",
			locked: false,
			published: null,
			snapshot: null,
		});
	}
	ctx.effect(() =>
		ctx.webServer.register({
			kind: "exact",
			path: indexPath,
			auth: "anonymous",
			async resource(request) {
				if (new URL(request.url).search)
					return new Response(null, { status: 400, headers });
				const body = indexes.get("team")?.snapshot;
				return new Response(request.method === "HEAD" ? null : body, {
					status: body ? 200 : 404,
					headers,
				});
			},
		}),
	);
	ctx.effect(() =>
		ctx.webServer.register({
			kind: "exact",
			path: managePath,
			async handler(req, res, peer) {
				function fail(status: number, error: string) {
					res.writeHead(status, headers).end(JSON.stringify({ error }));
				}
				if (peer?.principal.kind !== "owner")
					return fail(403, "Owner access required.");
				if (req.method !== "GET" && req.method !== "POST") {
					res.setHeader("allow", "GET, POST");
					return fail(405, "Expected GET or POST.");
				}
				const { host, origin } = req.headers;
				const advertised = ctx.get("webApp")?.getAdvertisedUrl();
				const root = advertised ? new URL(advertised) : undefined;
				const protocol =
					req.headers["x-forwarded-proto"] === "https"
						? "https:"
						: (ctx.webServer.protocol ?? "http:");
				const base =
					root?.host === host
						? root
						: host && URL.parse(`${protocol}//${host}`);
				if (
					!base ||
					base.host !== host ||
					(origin && origin !== base.origin) ||
					req.url?.includes("?")
				)
					return fail(400, "Invalid request URL.");
				const url = new URL(indexPath.slice(1), base).href;
				try {
					let state: Publication | undefined;
					if (req.method === "POST") {
						const input = await readCommand(req);
						if (lifetime.aborted) return fail(503, "Index unavailable.");
						state = await indexes.update("team", (current) =>
							change(current, input, url),
						);
					} else state = indexes.get("team");
					if (!state) return fail(500, "Missing index.");
					const { revision, draft, published, locked } = state;
					const view: State = { revision, draft, published, locked, url };
					res.writeHead(200, headers).end(JSON.stringify(view));
				} catch (error) {
					if (error instanceof Rejected)
						return fail(error.status, error.message);
					if (error instanceof IndexTooLarge) return fail(413, error.message);
					if (error instanceof MarketIndexError)
						return fail(422, error.message);
					if (error instanceof SyntaxError)
						return fail(422, "Invalid index JSON.");
					fail(500, "Index unavailable.");
				}
			},
		}),
	);
}
