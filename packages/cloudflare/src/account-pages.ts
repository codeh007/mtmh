const escaped: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

export const escapeHtml = (text: string) =>
	text.replace(/[&<>"']/g, (character) => escaped[character]);

export function page(
	request: Request,
	title: string,
	body: string,
	status = 200,
	headers?: HeadersInit,
) {
	const output = new Headers(headers);
	output.set("content-type", "text/html; charset=utf-8");
	output.set("cache-control", "no-store");
	output.set(
		"content-security-policy",
		"default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
	);
	output.set("referrer-policy", "same-origin");
	output.set("x-content-type-options", "nosniff");
	return new Response(
		request.method === "HEAD"
			? null
			: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${escapeHtml(title)} · MTM Harness</title><main><h1>${escapeHtml(title)}</h1>${body}</main></html>`,
		{ status, headers: output },
	);
}

export function redirect(
	location: string,
	authHeaders?: Headers,
	clearSite = false,
) {
	const headers = new Headers({ location, "cache-control": "no-store" });
	for (const cookie of authHeaders?.getSetCookie() ?? [])
		headers.append("set-cookie", cookie);
	if (clearSite) headers.set("clear-site-data", '"cache", "storage"');
	return new Response(null, { status: 303, headers });
}

export function actionAllowed(request: Request) {
	return request.headers.get("origin") === new URL(request.url).origin;
}

export async function readForm(request: Request) {
	if (!actionAllowed(request)) return page(request, "Forbidden", "", 403);
	if (
		request.headers
			.get("content-type")
			?.split(";", 1)[0]
			.trim()
			.toLowerCase() !== "application/x-www-form-urlencoded"
	)
		return page(request, "Unsupported form format", "", 415);
	const limit = 8192;
	if (Number(request.headers.get("content-length")) > limit)
		return page(request, "Form too large", "", 413);
	const reader = request.body?.getReader();
	if (!reader) return page(request, "Invalid form", "", 400);
	const buffer = new Uint8Array(limit);
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (size + value.byteLength > limit) {
				await reader.cancel().catch(() => {});
				return page(request, "Form too large", "", 413);
			}
			buffer.set(value, size);
			size += value.byteLength;
		}
	} finally {
		reader.releaseLock();
	}
	const data = new Map<string, string>();
	for (const [key, value] of new URLSearchParams(
		new TextDecoder().decode(buffer.subarray(0, size)),
	)) {
		if (data.has(key)) return page(request, "Invalid form", "", 400);
		data.set(key, value);
	}
	return data;
}

export const minPasswordLength = 12;
export const maxPasswordLength = 128;

export function loginPage(
	request: Request,
	message?: string,
	status = 200,
	headers?: HeadersInit,
) {
	return page(
		request,
		"Sign in",
		`${message ? `<p role="alert">${escapeHtml(message)}</p>` : ""}
<form method="post" action="/login">
<p><label>Email <input name="email" type="email" autocomplete="username" maxlength="254" required></label></p>
<p><label>Password <input name="password" type="password" autocomplete="current-password" maxlength="${maxPasswordLength}" required></label></p>
<button type="submit">Sign in</button></form>
<p>Need an account? Contact your site administrator.</p>`,
		status,
		headers,
	);
}

export function accountPage(
	request: Request,
	user: { name: string; email: string },
	adminPath?: string,
	message?: string,
	status = 200,
	headers?: HeadersInit,
) {
	return page(
		request,
		"Account",
		`<nav><a href="/harness">Workbench</a>${adminPath ? ` · <a href="${escapeHtml(adminPath)}">Manage accounts</a>` : ""}</nav>
<p>Signed in as ${escapeHtml(user.name)} (${escapeHtml(user.email)}).</p>
<form method="post" action="/account/logout"><button type="submit">Sign out</button></form>
<h2>Change password</h2>${message ? `<p role="alert">${escapeHtml(message)}</p>` : ""}
<p>Changing your password signs you out on all devices.</p>
<form method="post" action="/account/password">
<p><label>Current password <input name="currentPassword" type="password" autocomplete="current-password" maxlength="${maxPasswordLength}" required></label></p>
<p><label>New password <input name="newPassword" type="password" autocomplete="new-password" minlength="${minPasswordLength}" maxlength="${maxPasswordLength}" aria-describedby="password-requirements" required></label></p>
<p id="password-requirements">Use at least ${minPasswordLength} characters.</p>
<button type="submit">Change password</button></form>`,
		status,
		headers,
	);
}
