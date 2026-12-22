import { expect, it, vi } from "vitest";
import { createProfileApi } from "../src/client/profile-api.js";
import { createRequests } from "../src/client/requests.js";
import { denied } from "../src/client/shared.js";
import type { GomtmSession } from "../src/session.js";

it.each(["session", "owner", "query"] as const)(
	"discards memory grants read after %s cancellation",
	async (source) => {
		const controllers = {
			session: new AbortController(),
			owner: new AbortController(),
			query: new AbortController(),
		};
		const response = Response.json({ items: [] });
		const read = response.json.bind(response);
		response.json = async () => {
			const data = await read();
			controllers[source].abort();
			return data;
		};
		const fetch = vi.fn<GomtmSession["fetch"]>(async () => response);
		const client = createProfileApi(
			createRequests(
				{ signal: controllers.session.signal, fetch },
				controllers.owner.signal,
			),
		);
		await expect(
			client.listMemoryGrants(controllers.query.signal),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(fetch).toHaveBeenCalledWith(
			"/api/identity/memory-grants",
			expect.objectContaining({
				signal: expect.objectContaining({ aborted: true }),
			}),
		);
		if (source !== "query") {
			await expect(client.updateProfile("New name")).rejects.toMatchObject({
				name: "AbortError",
			});
			expect(fetch).toHaveBeenCalledTimes(1);
		}
	},
);

it.each(["fetch", "body"])(
	"discards a %s failure after the session is revoked",
	async (phase) => {
		const session = new AbortController();
		const fail = async () => {
			session.abort();
			throw new Error("stale response");
		};
		const response = Response.json({ items: [] });
		response.json = fail;
		const client = createProfileApi(
			createRequests(
				{
					signal: session.signal,
					fetch: phase === "fetch" ? fail : async () => response,
				},
				new AbortController().signal,
			),
		);
		await expect(
			client.listMemoryGrants(new AbortController().signal),
		).rejects.toMatchObject({ name: "AbortError" });
	},
);

it("treats a non-JSON forbidden response as loss of access", async () => {
	const client = createProfileApi(
		createRequests(
			{
				signal: new AbortController().signal,
				fetch: async () => new Response(null, { status: 403 }),
			},
			new AbortController().signal,
		),
	);
	const failure = await client
		.listSocialAccounts(new AbortController().signal)
		.catch((error) => error);
	expect(denied(failure)).toBe(true);
});
