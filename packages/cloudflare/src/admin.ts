import type { Context } from "@deepseek-ai/cordis";
import {
	actionAllowed,
	escapeHtml,
	maxPasswordLength,
	minPasswordLength,
	page,
	readForm,
	redirect,
} from "./account-pages.ts";
import type {} from "./http.ts";
import type { AccountRow } from "./identity.ts";

export const inject = ["workerHttp", "workerIdentity"];

const path = "/admin";
const pageSize = 25;

function member(account: AccountRow) {
	const { id, email, name, role, banned } = account;
	const operation = banned ? "enable" : "disable";
	return `<li><p>${escapeHtml(name)} · ${escapeHtml(email)} · ${role === "admin" ? "Administrator" : "Member"} · ${banned ? "Disabled" : "Active"}</p>${
		role === "user"
			? `
<form method="post" action="${path}/${operation}">
<input type="hidden" name="userId" value="${escapeHtml(id)}">
<button type="submit" aria-label="${banned ? "Enable" : "Disable"} ${escapeHtml(email)}">${banned ? "Enable" : "Disable"}</button></form>`
			: ""
	}</li>`;
}

export function apply(ctx: Context) {
	ctx.provide("workerAdmin", { path });
	async function fetch(request: Request) {
		const url = new URL(request.url);
		const listing = url.pathname === path;
		const method = request.method;
		if (listing ? method !== "GET" && method !== "HEAD" : method !== "POST")
			return page(request, "Method not allowed", "", 405, {
				allow: listing ? "GET, HEAD" : "POST",
			});
		if (!listing && !actionAllowed(request))
			return page(request, "Forbidden", "", 403);
		try {
			const admin = await ctx.workerIdentity.admin(request);
			if (admin instanceof Response) return admin;
			if (listing) {
				const offset = Number(url.searchParams.get("offset") ?? 0);
				if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000)
					return page(request, "Invalid page", "", 400);
				const { users, total } = await admin.list(offset, pageSize);
				return page(
					request,
					"Manage accounts",
					`<nav><a href="/account">Account</a> · <a href="/harness">Workbench</a></nav>
<h2>Create member</h2><p>Share the initial password privately. The member can change it after signing in.</p>
<form method="post" action="${path}/create">
<p><label>Name <input name="name" maxlength="120"></label></p>
<p><label>Email <input name="email" type="email" maxlength="254" required></label></p>
<p><label>Initial password <input name="password" type="password" autocomplete="new-password" minlength="${minPasswordLength}" maxlength="${maxPasswordLength}" required></label></p>
<button type="submit">Create member</button></form>
<h2>Accounts</h2>${users.length ? `<ul>${users.map(member).join("")}</ul>` : "<p>No accounts on this page.</p>"}
<nav aria-label="Account pages">${offset ? `<a href="${path}?offset=${Math.max(0, offset - pageSize)}">Previous</a>` : ""} ${offset + pageSize < total ? `<a href="${path}?offset=${offset + pageSize}">Next</a>` : ""}</nav>`,
				);
			}
			const form = await readForm(request);
			if (form instanceof Response) return form;
			if (url.pathname === `${path}/create`) {
				const email = form.get("email")?.trim().toLowerCase();
				const password = form.get("password");
				const name = form.get("name")?.trim() || email;
				if (
					!email ||
					email.length > 254 ||
					!name ||
					(form.get("name")?.length ?? 0) > 120 ||
					!password ||
					password.length < minPasswordLength ||
					password.length > maxPasswordLength ||
					[...form.keys()].some(
						(key) => !["email", "password", "name"].includes(key),
					)
				)
					return page(
						request,
						"Invalid account details",
						`<p><a href="${path}">Back to accounts</a></p>`,
						400,
					);
				await admin.create({ email, name, password });
			} else {
				const userId = form.get("userId");
				if (
					!userId ||
					!/^[a-zA-Z0-9_-]{1,128}$/.test(userId) ||
					form.size !== 1
				)
					return page(request, "Invalid account", "", 400);
				if (
					!(await admin.setDisabled(userId, url.pathname === `${path}/disable`))
				)
					return page(request, "Only member accounts can be changed", "", 403);
			}
			return redirect(path);
		} catch (error) {
			const code =
				typeof error === "object" && error && "statusCode" in error
					? error.statusCode
					: undefined;
			const status =
				code === 400 || code === 401 || code === 403 || code === 404
					? code
					: 503;
			return page(
				request,
				status === 503
					? "Account service unavailable"
					: "Could not update accounts",
				`<p><a href="${path}">Back to accounts</a></p>`,
				status,
			);
		}
	}
	ctx.effect(function* () {
		for (const route of [
			path,
			`${path}/create`,
			`${path}/disable`,
			`${path}/enable`,
		])
			yield ctx.workerHttp.register({ kind: "exact", path: route, fetch });
	});
}
