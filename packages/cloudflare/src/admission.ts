import type { Context } from "@deepseek-ai/cordis";
import { admissionHeader, type WorkbenchAdmission } from "./platform.ts";

declare module "@deepseek-ai/cordis" {
	interface Context {
		workerAdmission: {
			read(request: Request): WorkbenchAdmission | undefined;
			active(session: WorkbenchAdmission): Promise<boolean>;
		};
	}
}

export const inject = ["workerEnv", "durableObject"];

export function apply(ctx: Context) {
	const db = ctx.workerEnv.IDENTITY_DB as D1Database | undefined;
	if (typeof db?.prepare !== "function")
		throw new Error("Workbench admission requires the identity database");
	ctx.provide("workerAdmission", {
		read(request) {
			const raw = request.headers.get(admissionHeader);
			if (!raw || raw.length > 1024) return;
			try {
				const session = JSON.parse(raw) as Partial<WorkbenchAdmission> | null;
				if (
					!session ||
					typeof session.userId !== "string" ||
					session.userId !== ctx.durableObject.id.name ||
					typeof session.sessionId !== "string" ||
					!/^[\w-]{1,128}$/.test(session.sessionId) ||
					typeof session.expiresAt !== "number" ||
					!Number.isSafeInteger(session.expiresAt)
				)
					return;
				return {
					userId: session.userId,
					sessionId: session.sessionId,
					expiresAt: session.expiresAt,
				};
			} catch {
				return;
			}
		},
		active: (session) => isActiveSession(db, session),
	} satisfies Context["workerAdmission"]);
}

export async function isActiveSession(
	db: D1Database,
	{ userId, sessionId, expiresAt }: WorkbenchAdmission,
): Promise<boolean> {
	if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return false;
	const session = await db
		.prepare(
			`SELECT s.expiresAt FROM session s JOIN user u ON u.id = s.userId
			 WHERE s.id = ? AND s.userId = ? AND s.impersonatedBy IS NULL AND u.banned = 0`,
		)
		.bind(sessionId, userId)
		.first<{ expiresAt: string }>();
	return (
		session !== null &&
		Date.parse(session.expiresAt) === expiresAt &&
		expiresAt > Date.now()
	);
}
