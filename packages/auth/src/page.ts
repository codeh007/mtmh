export function page(view: string): string {
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Account access · DSH</title>
<style>
	:root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; color: light-dark(#192333, #eee); background: light-dark(#f5f6f8, #161719); --border: light-dark(#d7dde5, #464950); --muted: light-dark(#526071, #bdc5d2); }
	* { box-sizing: border-box; min-width: 0; }
	body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; }
	main { width: min(100%, 640px); background: light-dark(white, #212328); border: 1px solid var(--border); border-radius: 18px; padding: clamp(18px, 4vw, 32px); box-shadow: 0 12px 36px #1822300d; overflow-wrap: anywhere; }
	h1 { font-size: 26px; margin: 0; }
	h2 { font-size: 19px; margin: 0 0 10px; }
	p { color: var(--muted); margin: 4px 0 14px; }
	form, label, #people { display: grid; gap: 12px; }
	label { gap: 5px; font-weight: 600; }
	input, button { font: inherit; border-radius: 8px; padding: 10px 14px; }
	input { border: 1px solid var(--border); font-weight: normal; }
	button { border: 0; background: #1858cf; color: white; cursor: pointer; }
	button.secondary { background: light-dark(#edf2f7, #363a42); color: inherit; }
	button:disabled { opacity: .65; cursor: wait; }
	button:hover { filter: brightness(.9); }
	#status { color: light-dark(#b42318, #ffaba2); }
	#status:empty { margin: 0; }
	.user, header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
	.user button, header button { flex-shrink: 0; }
	small { display: block; color: var(--muted); }
	section { border-top: 1px solid var(--border); padding-top: 20px; margin-top: 20px; }
	summary { cursor: pointer; font-weight: 600; }
	code { display: block; padding: 12px; background: light-dark(#edf2f7, #363a42); user-select: all; }
	@media (max-width: 480px) { body { padding: 10px; } .user, header { align-items: flex-start; flex-direction: column; } }
</style>
<main>
	<header><h1>Account access</h1><button id="logout" class="secondary" hidden>Sign out</button></header>
	<p id="status" role="alert"></p>
	<div id="app">Loading…</div>
</main>
<script>
	const view = ${JSON.stringify(view)};
	const loginId = view === 'login' || view === 'activate' ? null : view;
	const app = document.querySelector('#app');
	const status = document.querySelector('#status');
	const logout = document.querySelector('#logout');
	const email = '<label>Email<input required name="email" type="email" maxlength="254" autocomplete="username"></label>';
	const password = '<label>Password<input required name="password" type="password" minlength="12" maxlength="128" autocomplete="new-password"></label>';
	const stale = 'Your sign-in has changed. Open account management again.';
	function invalidate() {
		app.replaceChildren();
		logout.hidden = true;
		status.textContent = stale;
	}
	async function request(action, data) {
		const headers = {};
		if (data) headers['content-type'] = 'application/json';
		if (loginId) headers['x-mtm-login'] = loginId;
		const response = await fetch('/auth/' + action, {
			method: data ? 'POST' : 'GET', headers,
			body: data ? JSON.stringify(data) : undefined,
			credentials: 'same-origin', cache: 'no-store', redirect: 'error',
		});
		const result = await response.json().catch(() => null);
		if (!response.ok || !result) {
			if (loginId && response.status === 401 && action !== 'password') invalidate();
			throw Error(result?.error || (loginId && response.status === 401 ? stale : 'Account service unavailable.'));
		}
		return result;
	}
	function form(action, fields, label) {
		return '<form data-action="' + action + '">' + fields + '<button>' + label + '</button></form>';
	}
	function showPeople(s) {
		const people = document.querySelector('#people');
		people.replaceChildren();
		for (const user of [...s.users, ...s.invites]) {
			const row = document.createElement('div');
			row.className = 'user';
			const name = document.createElement('div');
			name.textContent = user.email;
			const tag = document.createElement('small');
			tag.textContent = user.expiresAt ? (user.expiresAt > Date.now() ? 'Invited until ' + new Date(user.expiresAt).toLocaleString() : 'Invitation expired')
				: user.admin ? 'Administrator' : user.locked ? 'Locked · account predates invitations' : user.disabled ? 'Disabled' : 'Member';
			name.append(tag);
			row.append(name);
			if (!user.admin && !user.locked) {
				const button = document.createElement('button');
				button.className = 'secondary';
				button.textContent = user.expiresAt ? 'Revoke' : user.disabled ? 'Enable' : 'Disable';
				button.onclick = () => user.expiresAt ? act(button, 'revoke', { id: user.id })
					: act(button, 'disable', { id: user.id, disabled: !user.disabled });
				row.append(button);
			}
			people.append(row);
		}
	}
	async function check() {
		const s = await request('status');
		if (loginId !== (s.user?.loginId ?? null)) {
			invalidate();
			throw Error(stale);
		}
		return s;
	}
	const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('mtmh:login') : null;
	if (loginId) {
		const recheck = () => check().catch(invalidate);
		if (channel) channel.onmessage = recheck;
		window.addEventListener('pageshow', (event) => { if (event.persisted) recheck(); });
		document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
	}
	async function act(button, action, data) {
		button.disabled = true;
		status.textContent = '';
		try {
			const result = await request(action, data);
			if (action === 'invite' || action === 'revoke' || action === 'disable') {
				const s = await check();
				if (!app.hasChildNodes()) return;
				showPeople(s);
				const receipt = document.querySelector('#issued');
				if (action === 'invite') {
					receipt.querySelector('code').textContent = result.code;
					receipt.hidden = false;
					button.form.reset();
				} else if (action === 'revoke') receipt.hidden = true;
				return;
			}
			channel?.postMessage(null);
			channel?.close();
			location.replace(action === 'logout' || action === 'password' ? '/auth/login' : '/');
		} catch (error) {
			status.textContent = error.message;
			status.scrollIntoView({ block: 'nearest' });
		} finally { button.disabled = false; }
	}
	document.addEventListener('submit', (event) => {
		event.preventDefault();
		const f = event.target;
		act(f.querySelector('button'), f.dataset.action, Object.fromEntries(new FormData(f)));
	});
	logout.onclick = () => act(logout, 'logout', {});
	async function render() {
		if (view === 'login') {
			app.innerHTML = '<p>Sign in to DSH.</p>' + form('login', email + password.replace('new-password', 'current-password'), 'Sign in')
				+ '<section><details><summary>Use an invitation</summary><p>Choose a password of 12–128 characters.</p>'
				+ form('register', '<label>Invitation code<input required name="code" autocomplete="off" spellcheck="false" maxlength="64"></label>' + password, 'Create account') + '</details></section>';
			return;
		}
		const s = await check();
		if (view === 'activate' && !s.active) {
			app.innerHTML = '<p>Create the first administrator with a password of 12–128 characters.</p>' + form('activate', email + password, 'Create administrator');
			return;
		}
		if (!s.user || !loginId) return invalidate();
		logout.hidden = false;
		app.innerHTML = '<p id="you"></p>' + (s.user.admin ? '<section><h2>People</h2><div id="people"></div></section>'
			+ '<section><h2>Invite a member</h2><p>Share the single-use code privately. It expires in 24 hours.</p>'
			+ form('invite', email.replace('username', 'off'), 'Create invitation')
			+ '<div hidden id="issued"><p>Invitation code · shown only once</p><code></code></div></section>' : '')
			+ '<section><details><summary>Change password</summary><p>Choose 12–128 characters. Changing your password signs you out on every device.</p>'
			+ form('password', '<label>Current password<input name="currentPassword" type="password" required maxlength="128" autocomplete="current-password"></label>' + password.replace('Password', 'New password'), 'Save password') + '</details></section>';
		document.querySelector('#you').textContent = s.user.email;
		if (s.user.admin) showPeople(s);
	}
	render().catch((error) => { app.replaceChildren(); status.textContent = error.message; });
</script>
</html>`;
}
