export function page(): string {
	return `<!doctype html>
<html lang="en">
	<meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>
		Account access · DSH
	</title>
	<style>
		:root {
			font:
				16px/1.5 system-ui,
				sans-serif;
			color: #20242b;
			background: #f5f6f8;
		}
		* {
			box-sizing: border-box;
		}
		body {
			margin: 0;
			min-height: 100vh;
			display: grid;
			place-items: center;
			padding: 24px;
		}
		.card {
			width: min(100%, 760px);
			background: white;
			border: 1px solid #e3e6eb;
			border-radius: 18px;
			padding: 32px;
			box-shadow: 0 12px 36px #1822300d;
		}
		h1 {
			font-size: 26px;
			margin: 0 0 4px;
		}
		p {
			color: #626b78;
			margin: 0 0 20px;
		}
		.form {
			display: grid;
			gap: 14px;
			max-width: 420px;
		}
		label {
			display: grid;
			gap: 6px;
			font-weight: 600;
		}
		input {
			font: inherit;
			padding: 11px 12px;
			border: 1px solid #cbd1da;
			border-radius: 8px;
		}
		button {
			font: inherit;
			border: 0;
			border-radius: 8px;
			padding: 10px 16px;
			background: #155eef;
			color: white;
			cursor: pointer;
		}
		.secondary {
			background: #eef2f7;
			color: #252b35;
		}
		.status {
			min-height: 24px;
			color: #b42318;
			margin-top: 12px;
		}
		.users {
			display: grid;
			gap: 10px;
			margin: 20px 0;
		}
		.user {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 12px;
			padding: 12px;
			border: 1px solid #e3e6eb;
			border-radius: 10px;
		}
		.tag {
			font-size: 12px;
			color: #626b78;
			margin-left: 8px;
		}
		section {
			border-top: 1px solid #e9ebef;
			padding-top: 20px;
			margin-top: 24px;
		}
		.row {
			display: flex;
			gap: 8px;
		}
		@media (max-width: 520px) {
			.card {
				padding: 22px;
			}
			.user {
				align-items: flex-start;
				flex-direction: column;
			}
		}
	</style>
	<body>
		<main class="card">
			<header>
				<h1>Account access</h1>
				<p>Secure access for this DSH instance.</p>
			</header>
			<div id="app">Loading…</div>
		</main>
		<script>
			const app = document.querySelector("#app"),
				path = location.pathname,
				esc = (s) =>
					String(s).replace(
						/[&<>"']/g,
						(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
					);
			async function req(url, data) {
				const r = await fetch(url, {
					method: data ? "POST" : "GET",
					headers: data ? { "content-type": "application/json" } : {},
					body: data ? JSON.stringify(data) : undefined,
					credentials: "same-origin",
					cache: "no-store",
				});
				const j = await r.json().catch(() => ({ error: "Unexpected server response" }));
				if (!r.ok) throw Error(j.error || "Request failed");
				return j;
			}
			function form(title, url, fields, submit, description = "") {
				app.innerHTML =
					"<h2>" +
					title +
					"</h2>" +
					(description ? "<p>" + description + "</p>" : "") +
					'<form class="form">' +
					fields
						.map(
							(f) =>
								"<label>" +
								f.label +
								'<input name="' +
								f.name +
								'" type="' +
								(f.type || "text") +
								'" required maxlength="' +
								(f.max || 128) +
								'" ' +
								(f.min ? 'minlength="' + f.min + '"' : "") +
								' autocomplete="' +
								(f.auto || "off") +
								'"></label>',
						)
						.join("") +
					"<button>" +
					submit +
					'</button></form><div class="status" role="status" aria-live="polite"></div>';
				app.querySelector("form").onsubmit = async (e) => {
					e.preventDefault();
					const b = app.querySelector("button"),
						s = app.querySelector(".status");
					b.disabled = true;
					s.textContent = "";
					try {
						await req(url, Object.fromEntries(new FormData(e.currentTarget)));
						location.assign("/");
					} catch (x) {
						s.textContent = x.message;
						b.disabled = false;
					}
				};
			}
			const email = { name: "email", label: "Email", type: "email", max: 254 },
				pass = {
					name: "password",
					label: "Password",
					type: "password",
					min: 12,
					max: 128,
					auto: "new-password",
				};
			function rows(users) {
				return users
					.map(
						(u) =>
							'<div class="user"><div>' +
							esc(u.email) +
							' <span class="tag">' +
							(u.admin ? "Administrator" : u.disabled ? "Disabled" : "Member") +
							'</span></div><div class="row">' +
							(!u.admin
								? '<button class="secondary" data-disable="' +
									esc(u.id) +
									'" data-value="' +
									!u.disabled +
									'">' +
									(u.disabled ? "Enable" : "Disable") +
									"</button>"
								: "") +
							'<button class="secondary" data-reset="' +
							esc(u.id) +
							'" data-email="' +
							esc(u.email) +
							'">Reset password</button></div></div>',
					)
					.join("");
			}
			async function manage(s) {
				if (!s.active) {
					form(
						"Create administrator",
						"/auth/activate",
						[email, pass],
						"Create administrator",
						"This first account will have full access.",
					);
					return;
				}
				if (!s.user) {
					location.replace("/auth/login");
					return;
				}
				if (!s.user.admin) {
					app.innerHTML =
						"<h2>Signed in</h2><p>Account: " +
						esc(s.user.email) +
						'</p><button id="out" class="secondary">Sign out</button>';
					app.querySelector("#out").onclick = () =>
						req("/auth/logout", {}).then(() => location.assign("/auth/login"));
					return;
				}
				app.innerHTML =
					'<h2>People</h2><div class="users">' +
					rows(s.users || []) +
					'</div><section><h2>Add a member</h2><form class="form"><label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label><label>Temporary password<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="new-password"></label><button>Add account</button></form></section><div class="status" role="status" aria-live="polite"></div><section><button id="out" class="secondary">Sign out</button></section>';
				app.querySelector("form").onsubmit = (e) => {
					e.preventDefault();
					act(() =>
						req("/auth/users", Object.fromEntries(new FormData(e.currentTarget))).then(() =>
							location.reload(),
						),
					);
				};
				app
					.querySelectorAll("[data-disable]")
					.forEach(
						(b) =>
							(b.onclick = () =>
								act(() =>
									req("/auth/disable", {
										id: b.dataset.disable,
										disabled: b.dataset.value === "true",
									}).then(() => location.reload()),
								)),
					);
				app.querySelectorAll("[data-reset]").forEach(
					(b) =>
						(b.onclick = () => {
							app.querySelector(".status").innerHTML =
								'<form class="form" id="reset"><label>New password for ' +
								esc(b.dataset.email) +
								'<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="new-password"></label><div class="row"><button>Reset password</button><button type="button" class="secondary" id="cancel">Cancel</button></div></form>';
							const f = app.querySelector("#reset");
							f.onsubmit = (e) => {
								e.preventDefault();
								act(() =>
									req("/auth/reset", {
										id: b.dataset.reset,
										password: new FormData(f).get("password"),
									}).then(() =>
										b.dataset.reset === s.user.id ? location.replace("/auth/login") : location.reload(),
									),
								);
							};
							app.querySelector("#cancel").onclick = () => {
								app.querySelector(".status").textContent = "";
							};
						}),
				);
				app.querySelector("#out").onclick = () =>
					req("/auth/logout", {}).then(() => location.assign("/auth/login"));
			}
			async function act(run) {
				const s = app.querySelector(".status");
				s.textContent = "";
				try {
					await run();
				} catch (e) {
					s.textContent = e.message;
				}
			}
			(async () => {
				try {
					const s = await req("/auth/status");
					if (path === "/auth/manage") await manage(s);
					else if (s.active)
						form("Sign in", "/auth/login", [email, { ...pass, auto: "current-password" }], "Sign in");
					else
						form(
							"Create administrator",
							"/auth/activate",
							[email, pass],
							"Create administrator",
							"Set up the first administrator account.",
						);
				} catch (e) {
					if (path === "/auth/login")
						form("Sign in", "/auth/login", [email, { ...pass, auto: "current-password" }], "Sign in");
					else if (path === "/auth/manage") location.replace("/auth/login");
					else {
						app.innerHTML =
							'<p class="status">' +
							esc(e.message) +
							'</p><button onclick="location.reload()">Try again</button>';
					}
				}
			})();
		</script>
	</body>
</html>
`;
}
