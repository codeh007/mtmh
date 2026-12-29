import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { defineDomain, domainTable } from "@deepseek-ai/dsh-storage-domain";
import { z } from "zod";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const account = z.object({
	id: z.uuid(),
	email: z.email(),
	admin: z.boolean(),
	disabled: z.boolean(),
	salt: hash,
	verifier: hash,
	sessions: z
		.array(z.object({ key: hash, expires: z.number().int().positive() }))
		.max(8),
});
export type Account = z.infer<typeof account>;
export const accounts = defineDomain({
	name: "mtmh_auth",
	version: 1,
	tables: { users: domainTable<string, Account>(account) },
});
export const lifetime = 86400;
export const loginForm = z.object({
	email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
	password: z.string().min(12).max(128),
});
export const resetForm = z.object({
	id: z.uuid(),
	password: loginForm.shape.password,
});
export const disableForm = z.object({ id: z.uuid(), disabled: z.boolean() });
export function profile({ id, email, admin, disabled }: Account) {
	return { id, email, admin, disabled };
}
export function sessionKey(token: string) {
	return createHash("sha256").update(token).digest("hex");
}
export function issue(user: Account) {
	const token = randomBytes(32).toString("hex");
	const now = Date.now();
	const sessions = user.sessions.filter((item) => item.expires > now).slice(-7);
	sessions.push({ key: sessionKey(token), expires: now + lifetime * 1000 });
	return { token, user: { ...user, sessions } };
}
function derive(password: string, salt: string) {
	return new Promise<string>((resolve, reject) => {
		scrypt(password, salt, 32, { N: 16384, r: 8, p: 5 }, (error, key) => {
			if (error) reject(error);
			else resolve(key.toString("hex"));
		});
	});
}
export async function passwordRecord(password: string) {
	const salt = randomBytes(32).toString("hex");
	return { salt, verifier: await derive(password, salt), sessions: [] };
}
export async function matches(password: string, user: Account | undefined) {
	const verdict = await derive(password, user?.salt ?? "0".repeat(64));
	const encoder = new TextEncoder();
	return (
		user !== undefined &&
		!user.disabled &&
		timingSafeEqual(encoder.encode(verdict), encoder.encode(user.verifier))
	);
}
