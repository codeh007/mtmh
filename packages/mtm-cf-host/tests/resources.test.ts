import assert from "node:assert/strict";
import test from "node:test";
import { resources } from "../src/resources.ts";

const request = (path: string, method = "GET") =>
	new Request(`https://site.test${path}`, { method });

test("a resource owns its path segments only while registered, and cannot set site cookies", async () => {
	const web = resources();
	const dispose = web.register({
		kind: "prefix",
		path: "/manual",
		auth: "anonymous",
		async resource(req) {
			return new Response(req.url, {
				headers: {
					"content-type": "text/plain",
					"set-cookie": "site=override",
				},
			});
		},
	});
	const response = await web.fetch(request("/manual/intro?q=1"));
	assert.equal(await response.text(), "https://site.test/manual/intro?q=1");
	assert.equal(response.headers.get("set-cookie"), null);
	assert.equal((await web.fetch(request("/manuals"))).status, 404);
	const head = await web.fetch(request("/manual", "HEAD"));
	assert.equal(head.headers.get("content-type"), "text/plain");
	assert.equal(head.body, null);
	assert.equal((await web.fetch(request("/manual", "POST"))).status, 405);
	dispose();
	assert.equal((await web.fetch(request("/manual"))).status, 404);
});

test("resource redirects preserve the query but cannot leave the registered path", async () => {
	const web = resources();
	web.register({
		kind: "prefix",
		path: "/manual",
		auth: "anonymous",
		resource: async (req) =>
			Response.redirect(new URL(req.url).searchParams.get("to") ?? "", 308),
	});
	const redirect = (to: string) =>
		web.fetch(request(`/manual/index.html?to=${encodeURIComponent(to)}`));
	const response = await redirect("https://site.test/manual/?q=hello");
	assert.equal(response.status, 308);
	assert.equal(response.headers.get("location"), "/manual/?q=hello");
	for (const to of [
		"https://site.test/manuals",
		"https://other.test/manual",
		"https://site.test/access",
	]) {
		assert.equal((await redirect(to)).status, 502);
	}
});

test("resource registration rejects platform namespaces, ambiguous ownership and unsupported authentication", () => {
	const web = resources();
	const route = {
		kind: "prefix",
		path: "/manual",
		auth: "anonymous",
		resource: async () => new Response(null),
	} as const;
	web.register(route);
	for (const path of [
		"/",
		"/_bootstrap",
		"/api/settings",
		"/access",
		"/plugins",
		"/assets",
		"/manual",
		"/manual/x",
	]) {
		assert.throws(() => web.register({ ...route, path }));
	}
	assert.throws(() =>
		web.register({ ...route, path: "/private", auth: "required" }),
	);
	assert.throws(() =>
		web.register({
			kind: "exact",
			path: "/node",
			auth: "anonymous",
			handler() {},
		}),
	);
});
