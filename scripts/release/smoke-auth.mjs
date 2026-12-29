import assert from "node:assert/strict";

export async function smokeAuth(admin, origin) {
	await admin.goto(`${origin}/auth/manage`);
	await admin.getByLabel("Email", { exact: true }).fill("owner@example.test");
	await admin
		.getByLabel("Password", { exact: true })
		.fill("Owner-password-2026");
	await admin
		.getByRole("button", { name: "Create administrator", exact: true })
		.click();
	await admin.waitForURL(`${origin}/`);
	const ownerStatus = await admin.request.get(`${origin}/auth/status`);
	assert.equal(ownerStatus.status(), 200);
	const ownerLoginId = (await ownerStatus.json()).user.loginId;
	await admin.goto(`${origin}/auth/manage?loginId=${ownerLoginId}`);
	await admin.getByRole("heading", { name: "People", exact: true }).waitFor();
	await admin.getByLabel("Email", { exact: true }).fill("member@example.test");
	await admin
		.getByRole("button", { name: "Create invitation", exact: true })
		.click();
	const issued = admin.locator("code");
	await issued.waitFor();
	const code = await issued.textContent();
	const memberContext = await admin
		.context()
		.browser()
		.newContext({ locale: "en-US" });
	try {
		await memberContext.route(/^https?:/, (route) =>
			new URL(route.request().url()).origin === origin
				? route.continue()
				: route.abort(),
		);
		const member = await memberContext.newPage();
		await member.goto(`${origin}/auth/login`);
		await member.getByText("Use an invitation", { exact: true }).click();
		await member.getByLabel("Invitation code").fill(code);
		await member
			.locator("details")
			.getByLabel("Password", { exact: true })
			.fill("Member-password-2026");
		await member
			.getByRole("button", { name: "Create account", exact: true })
			.click();
		await member.waitForURL(`${origin}/`);
		const status = await member.request.get(`${origin}/auth/status`);
		assert.equal(status.status(), 200);
		const memberInfo = await status.json();
		assert.equal(memberInfo.user.admin, false);
		assert.equal(memberInfo.users, undefined);
		assert.equal(memberInfo.invites, undefined);
		assert.equal(
			(await member.request.get(`${origin}/indexes/team/manage`)).status(),
			403,
		);
		const published = await fetch(`${origin}/indexes/team/index.json`, {
			redirect: "error",
		});
		assert.equal(published.status, 200);
		assert.equal((await published.json()).title, "Reviewed releases");
		await member.goto(
			`${origin}/auth/manage?loginId=${memberInfo.user.loginId}`,
		);
		await member.getByText("Change password", { exact: true }).click();
		await member.getByLabel("Current password").fill("Member-password-2026");
		await member.getByLabel("New password").fill("Member-password-2027");
		await member.getByRole("button", { name: "Save password" }).click();
		await member.waitForURL(`${origin}/auth/login`);
		assert.equal(
			(await member.request.get(`${origin}/auth/status`)).status(),
			401,
		);
		async function signIn() {
			await member
				.getByLabel("Email", { exact: true })
				.fill("member@example.test");
			await member
				.locator("form")
				.filter({ hasText: "Sign in" })
				.getByLabel("Password", { exact: true })
				.fill("Member-password-2027");
			await member
				.getByRole("button", { name: "Sign in", exact: true })
				.click();
			await member.waitForURL(`${origin}/`);
		}
		await signIn();
		await admin.goto(`${origin}/auth/manage?loginId=${ownerLoginId}`);
		const memberRow = admin
			.locator(".user")
			.filter({ hasText: "member@example.test" });
		await memberRow
			.getByRole("button", { name: "Disable", exact: true })
			.click();
		await memberRow
			.getByRole("button", { name: "Enable", exact: true })
			.waitFor();
		assert.equal(
			(await member.request.get(`${origin}/auth/status`)).status(),
			401,
		);
		assert.equal((await member.request.get(`${origin}/docs/`)).status(), 200);
		await member.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
		assert.equal(member.url(), `${origin}/auth/login`);
		await memberRow
			.getByRole("button", { name: "Enable", exact: true })
			.click();
		await admin.getByRole("button", { name: "Disable", exact: true }).waitFor();
		await signIn();
		await member.goto(`${origin}/auth/manage`);
		await member.getByRole("button", { name: "Sign out", exact: true }).click();
		await member.waitForURL(`${origin}/auth/login`);
		assert.equal(
			(await member.request.get(`${origin}/auth/status`)).status(),
			401,
		);
		console.log(
			"Auth smoke passed: owner setup, invitation, registration, password change, disable, re-login and logout",
		);
	} finally {
		await memberContext.close();
	}
}
