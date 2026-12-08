import { z } from "zod";

export const ownerIdSchema = z.uuid().brand<"OwnerId">();
export const connectionIdSchema = z.uuid().brand<"ConnectionId">();
export type OwnerId = z.infer<typeof ownerIdSchema>;
export type ConnectionId = z.infer<typeof connectionIdSchema>;
export type ConnectionRef = { ownerId: OwnerId; connectionId: ConnectionId };

const provider = z.literal("github");
const providerInput = z.strictObject({ provider });
const idParam = z.object({ connectionId: connectionIdSchema });
const cursor = z.tuple([
	z.iso
		.datetime({ offset: true })
		.max(35)
		.regex(/^(?!0000-).*(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/),
	z.uuid(),
]);
const summary = z
	.object({
		id: z.uuid(),
		provider,
		external_id: z.string(),
		display_name: z.string(),
		created_at: z.string(),
	})
	.meta({ id: "AppConnection" });
const detail = summary
	.extend({ manageUrl: z.url().nullable() })
	.meta({ id: "AppConnectionDetail" });

export type ConnectionProvider = z.infer<typeof provider>;
export type ConnectionCursor = z.infer<typeof cursor>;
export type ConnectionRecord = z.infer<typeof summary>;
export type ConnectionDetail = z.infer<typeof detail>;

export const connectionBasePath = "/api/connections";
export const connectionCallbackPath = `${connectionBasePath}/callback/github`;
export const connectionFlowMaxAgeSeconds = 600;
export const connectionSchemas = {
	listQuery: z.strictObject({
		cursor: z
			.string()
			.regex(/^[^_]+_[0-9a-f-]{36}$/)
			.transform((value) => value.split("_"))
			.pipe(cursor)
			.optional(),
	}),
	authorizeBody: providerInput,
	callbackParams: providerInput,
	connectionParams: idParam,
	proxyParams: idParam.extend({ path: z.string() }),
};

export const connectionErrorCodes = [
	"invalid_request",
	"unsupported_media_type",
	"connection_not_found",
	"dependency_failed",
	"github_app_not_configured",
] as const;
export const connectionProxyErrorCodes = [
	"invalid_request",
	"forbidden",
	"connection_not_found",
	"dependency_failed",
	"connection_reauthorization_required",
	"github_timeout",
	"github_unavailable",
] as const;
export const connectionCallbackErrorSchema = (
	hostCodes: readonly string[] = [],
) =>
	z.object({
		code: z.enum([
			...hostCodes,
			...connectionErrorCodes,
			"connection_state_invalid",
			"github_authorization_failed",
			"github_unavailable",
		]),
	});

const commonErrorStatuses = [400, 401, 403, 502, 503] as const;
const ownedConnectionStatuses = [...commonErrorStatuses, 404] as const;

export const connectionRoutes = {
	list: {
		method: "GET",
		path: "/",
		operationId: "connectionsList",
		description: "Own application connections",
		statuses: commonErrorStatuses,
		response: z.object({
			connections: z.array(summary),
			next: z
				.string()
				.nullable()
				.describe(
					"Pass this value as cursor for the next page. Null on the last page.",
				),
		}),
	},
	authorize: {
		method: "POST",
		path: "/authorize",
		operationId: "connectionAuthorize",
		description: "Start GitHub authorization",
		statuses: [...commonErrorStatuses, 415],
		response: z.object({ url: z.url() }),
	},
	callback: {
		method: "GET",
		path: "/callback/:provider",
		operationId: "connectionCallback",
		description: "Redirect to the connection or to the list with a result code",
		statuses: [],
		response: undefined,
		redirect: { status: 303, header: "Location" },
		queryParams: ["state", "code", "error"],
	},
	get: {
		method: "GET",
		path: "/:connectionId",
		operationId: "connectionGet",
		description: "Own connection and installation page",
		statuses: ownedConnectionStatuses,
		response: detail,
	},
	proxy: {
		method: "GET",
		path: "/:connectionId/proxy/:path{.+}",
		operationId: "connectionProxy",
		description: "GitHub status and streamed body.",
		statuses: [...ownedConnectionStatuses, 409, 504],
		response: "upstream",
	},
	disconnect: {
		method: "DELETE",
		path: "/:connectionId",
		operationId: "connectionDelete",
		description: "Disconnect own external account",
		statuses: ownedConnectionStatuses,
		response: undefined,
	},
} as const;
