export type Site = {
	active: boolean;
	revision: number;
	digest: string;
	actions: string[];
	scopes: Record<string, string>;
	upgrades: { digest: string; version: string }[];
	unavailable?: { version: string; reason: string }[];
	pending?: readonly {
		id: string;
		name: string;
		digest: string;
		config?: Record<string, string | number | boolean>;
		disabled?: boolean;
	}[];
};

export type Member = {
	space: string;
	username: string;
	enabled: number;
	manage: number;
};
type Account = Member & { grants: Set<string> };

const escapeHtml = (text: string) =>
	text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");

const hidden = (name: string, value: string) =>
	`<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;

function form(action: string, label: string, fields = "") {
	return `<form method="post" action="/access/${action}">${fields}<button>${escapeHtml(label)}</button></form>`;
}

export function page(title: string, content: string, status = 200) {
	const nonce = crypto.randomUUID();
	return new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · MTM Harness</title><style nonce="${nonce}">
:root{color-scheme:light dark;font:1rem/1.5 system-ui,sans-serif;--line:color-mix(in srgb,CanvasText 20%,Canvas)}
body{margin:0 auto;max-width:44rem;padding:clamp(1rem,5vw,3rem);overflow-wrap:anywhere}
header,article,section{padding:1rem 0;border-bottom:1px solid var(--line)}
h1,h2,p{margin:.5rem 0}h1{font-size:1.65rem}h2{font-size:1.2rem}header,nav,form{display:flex;align-items:center;flex-wrap:wrap;gap:.65rem}
header{justify-content:space-between}form{margin:.65rem 0}form:has(label){display:grid;max-width:24rem;gap:1rem;margin:1.5rem 0}
.settings{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(18rem,100%),1fr));gap:1.5rem;align-items:start}.settings form{margin:0}
label{display:grid;gap:.25rem}input,button{font:inherit;box-sizing:border-box;padding:.55rem .8rem;border:1px solid var(--line);border-radius:.5rem}
input{min-width:0;width:100%}button{cursor:pointer}button:hover{border-color:CanvasText}form:has(label) button{background:CanvasText;color:Canvas}
code{font-size:.9rem}summary{cursor:pointer}a{color:LinkText}small{font-size:.85rem}
</style></head><body><header><strong>MTM Harness</strong><span>Account &amp; access</span></header>
<main><h1>${escapeHtml(title)}</h1>${content}</main></body></html>`,
		{
			status,
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "private, no-store",
				"content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
				"referrer-policy": "same-origin",
				"x-content-type-options": "nosniff",
			},
		},
	);
}

const password = (label: string, name: string, purpose: "current" | "new") =>
	`<label>${label}<input type="password" name="${name}" autocomplete="${purpose}-password" required minlength="8" maxlength="128"></label>`;

const credentials = (create: boolean) => `
<label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="64"></label>
${password("Password", "password", create ? "new" : "current")}
${create ? "<small>Use 3–64 letters, digits, dots, hyphens or underscores for the username and 8–128 characters for the password.</small>" : ""}`;

export function setup(origin: string, { revision, digest }: Site) {
	return page(
		"Protect this site",
		`<p>To create the first administrator, open <a href="/_bootstrap" target="_blank" rel="noreferrer">${escapeHtml(origin)}/_bootstrap</a> as the site operator. Use these values to issue a one-time confirmation code:</p>
<p>Revision: <code>${revision}</code><br>Digest: <code>${escapeHtml(digest)}</code></p>
<p>Enter the confirmation code below within 10 minutes. Never give the site management code to this plugin.</p>
<p>After confirmation, everyone must sign in. The public workspace stays separate.</p>
${form(
	"claim",
	"Create administrator",
	`${hidden("revision", String(revision))}${hidden("digest", digest)}
<label>Site confirmation code<input type="password" name="proof" required autocomplete="off"></label>${credentials(true)}`,
)}`,
	);
}

export function login(error = false) {
	return page(
		"Sign in",
		`${error ? '<p role="alert">Sign-in failed. Check your username and password or contact your administrator.</p>' : ""}${form("login", "Sign in", credentials(false))}`,
		error ? 401 : 200,
	);
}

function installation({ pending, revision, digest }: Site) {
	if (!pending?.length) return "";
	const selection =
		hidden("revision", String(revision)) + hidden("digest", digest);
	const rows = pending.map(
		({ name, id, digest, config, disabled }) =>
			`<li><strong>${escapeHtml(name)}</strong>${id === name ? "" : ` (${escapeHtml(id)})`} · ${disabled ? "Disabled" : "Enabled"}
<br><code>${escapeHtml(digest)}</code><br>${config ? `<code>${escapeHtml(JSON.stringify(config))}</code>` : "Plugin defaults"}</li>`,
	);
	return `<section><h2>Remaining plugins</h2><p>Install the plugins the site operator selected, or skip them and keep only site identity.</p>
<ol>${rows.join("")}</ol><nav>${form("continue", "Continue installation", selection)}${form("skip", "Skip", selection)}</nav></section>`;
}

function controls(user: Account, site: Site) {
	const target = hidden("username", user.username);
	const role = user.manage ? "member" : "admin";
	const status = user.enabled ? "disabled" : "active";
	const permissions =
		user.enabled && !user.manage
			? site.actions.map((action) => {
					const scope = site.scopes[action];
					const allowed = user.grants.has(scope);
					return form(
						"grant",
						`${allowed ? "Revoke" : "Allow"} ${action}`,
						target +
							hidden("action", action) +
							hidden("scope", scope) +
							hidden("allowed", allowed ? "0" : "1"),
					);
				})
			: [];
	return `<article><h2>${escapeHtml(user.username)}</h2><p>${user.manage ? "Administrator" : "Member"} · ${user.enabled ? "Active" : "Disabled"}</p>
<nav>${user.enabled ? form("role", user.manage ? "Make member" : "Make administrator", target + hidden("role", role)) : ""}
${user.manage ? "" : form("status", user.enabled ? "Disable account" : "Enable account", target + hidden("status", status))}</nav>
${permissions.length ? `<details><summary>Plugin permissions</summary>${permissions.join("")}</details>` : ""}</article>`;
}

export function account(
	current: Member,
	site: Site,
	users: Account[],
	displayName: string,
	saved: string | null,
) {
	const notice =
		saved === "profile"
			? "Display name saved."
			: saved === "password"
				? "Password changed. Other devices have been signed out."
				: "";
	const username = escapeHtml(current.username);
	const settings = `<section class="settings" aria-label="Account settings">${form(
		"profile",
		"Save display name",
		`<label>Display name<input name="displayName" value="${escapeHtml(displayName)}" autocomplete="nickname" required maxlength="64"></label>
<small>Keep signing in with your username: <strong>${username}</strong></small>`,
	)}${form(
		"password",
		"Change password",
		`<input type="hidden" autocomplete="username" value="${username}">
${password("Current password", "currentPassword", "current")}${password("New password", "newPassword", "new")}
<small>Use 8–128 characters. Changing your password signs you out on other devices.</small>`,
	)}</section>`;
	const panel = current.manage
		? `<section><details><summary>Create member</summary>${form("create", "Create member", credentials(true))}</details></section>
${users.map((user) => controls(user, site)).join("")}
<section><h2>Site identity</h2><p>Revision ${site.revision} · <code>${escapeHtml(site.digest)}</code></p>
${(site.unavailable ?? []).map(({ version, reason }) => `<p>${escapeHtml(version)} unavailable: ${escapeHtml(reason)}</p>`).join("")}
${site.upgrades.map(({ digest, version }) => `<p><code>${escapeHtml(digest)}</code></p>${form("replace", `Switch to ${version}`, hidden("revision", String(site.revision)) + hidden("digest", digest))}`).join("")}</section>`
		: `<p>Member</p><h2>Plugin permissions</h2>${
				site.actions
					.filter((action) => users[0].grants.has(site.scopes[action]))
					.map((action) => `<p>${escapeHtml(action)}</p>`)
					.join("") || "<p>No plugin permissions granted.</p>"
			}`;
	return page(
		displayName,
		`<nav><a href="/">Open workbench</a>${form("logout", "Sign out")}</nav>
${notice ? `<p role="status">${notice}</p>` : ""}${current.manage ? installation(site) : ""}${settings}${panel}`,
	);
}
