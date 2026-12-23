import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { URL } from "node:url";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { maxPasswordLength, minPasswordLength } from "./account-pages.ts";

interface IdentityStatement {
	sql: string;
	params?: string[];
}

export type IdentityBatch = (
	batch: IdentityStatement[],
) => Promise<{ results: Record<string, unknown>[] }[]>;

export function validEmail(email: unknown): email is string {
	return (
		typeof email === "string" &&
		email.length <= 254 &&
		/^(?!\.)(?!.*\.\.)[a-z0-9_'+.-]*[a-z0-9_+-]@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(
			email,
		)
	);
}

export function validPassword(password: unknown): password is string {
	return (
		typeof password === "string" &&
		password.length >= minPasswordLength &&
		password.length <= maxPasswordLength
	);
}

export async function seedInitialAdmin(
	batch: IdentityBatch,
	email: string,
	password: string,
) {
	if (!validEmail(email) || !validPassword(password))
		throw new Error("Invalid first administrator email or password.");
	const userId = randomUUID();
	const accountId = randomUUID();
	const now = new Date().toISOString();
	const hash = await hashPassword(password);
	const [user] = await batch([
		{
			sql: `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, role)
				SELECT ?1, ?2, ?2, 1, ?3, ?3, 'admin'
				WHERE NOT EXISTS (SELECT 1 FROM user)
					AND NOT EXISTS (SELECT 1 FROM account)
					AND NOT EXISTS (SELECT 1 FROM session)
					AND NOT EXISTS (SELECT 1 FROM verification)
					AND NOT EXISTS (SELECT 1 FROM rateLimit)
				RETURNING id`,
			params: [userId, email, now],
		},
		{
			sql: `INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
				SELECT ?1, id, 'credential', id, ?2, ?3, ?3 FROM user WHERE id = ?4`,
			params: [accountId, hash, now, userId],
		},
	]);
	return user?.results[0]?.id === userId;
}

export async function prepareIdentity(
	batch: IdentityBatch,
	firstAdmin?: { email: string; password: string },
) {
	if (firstAdmin) {
		const [tables] = await batch([
			{
				sql: "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'",
			},
		]);
		if (!tables.results.length) {
			const schema = await readFile(
				new URL("../identity.sql", import.meta.url),
				"utf8",
			);
			await batch(
				schema
					.split(";")
					.map((sql) => sql.trim())
					.filter(Boolean)
					.map((sql) => ({ sql })),
			);
		} else if (
			tables.results.length !== 5 ||
			tables.results.some(
				({ name }) =>
					typeof name !== "string" ||
					!["user", "session", "account", "verification", "rateLimit"].includes(
						name,
					),
			)
		) {
			return "Existing D1 has unrelated tables or an incomplete identity schema.";
		}
		const [initial] = await batch([
			{
				sql: `SELECT account.password AS hash FROM user
				JOIN account ON account.userId = user.id AND account.accountId = user.id AND account.providerId = 'credential'
				WHERE user.email = ? AND user.role = 'admin' AND user.banned = 0`,
				params: [firstAdmin.email],
			},
		]);
		const hash = initial.results[0]?.hash;
		if (
			!(typeof hash === "string"
				? await verifyPassword({ hash, password: firstAdmin.password })
				: await seedInitialAdmin(batch, firstAdmin.email, firstAdmin.password))
		) {
			return "The identity database does not match the configured first administrator credentials. No existing credentials were changed.";
		}
	}
	const [ready] = await batch([
		{
			sql: `SELECT EXISTS (SELECT 1 FROM user JOIN account ON account.userId = user.id AND account.accountId = user.id
				WHERE user.role = 'admin' AND user.banned = 0 AND account.providerId = 'credential' AND account.password IS NOT NULL) AS admin,
			EXISTS (SELECT 1 FROM session), EXISTS (SELECT 1 FROM verification), EXISTS (SELECT 1 FROM rateLimit)`,
		},
	]);
	if (ready.results[0]?.admin !== 1)
		return "The identity database is not initialized or has no enabled administrator.";
	return undefined;
}
