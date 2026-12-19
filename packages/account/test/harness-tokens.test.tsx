import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { createTranslator } from "use-intl/core";
import { afterEach, expect, it, vi } from "vitest";
import type { CreateTokenBody } from "../src/client/developer-api.js";
import { Tokens } from "../src/client/tokens.js";
import { en } from "../src/client/tokens-locale.js";
import { developerApi } from "./developer-api-fixture.js";

const t = createTranslator({ locale: "en", messages: en });

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("grants a files token access to only the selected bucket", async () => {
	const notesId = `b${"b".repeat(20)}`;
	const writes: CreateTokenBody[] = [];
	const scopes = { items: { enum: ["files:write", "tasks:read"] } };
	const content = {
		"application/json": { schema: { properties: { scopes } } },
	};
	const metadata = vi.fn(async () =>
		Response.json({
			paths: {
				"/api/account/tokens": { post: { requestBody: { content } } },
			},
		}),
	);
	vi.stubGlobal("fetch", metadata);
	const client = developerApi(async (path, init) => {
		if (path === "/api/account/tokens" && init?.method === "POST") {
			writes.push(JSON.parse(String(init.body)));
			return Response.json({ secret: crypto.randomUUID() });
		}
		const createdAt = "2026-01-01T00:00:00.000Z";
		const secondPage = path === "/api/files/buckets?cursor=next%2Bbuckets";
		if (!secondPage && path !== "/api/files/buckets")
			throw new Error("Unexpected operation");
		return Response.json({
			buckets: secondPage
				? [{ id: notesId, name: "Notes", createdAt }]
				: [{ id: `b${"a".repeat(20)}`, name: "Photos", createdAt }],
			nextCursor: secondPage ? null : "next+buckets",
		});
	});

	render(
		<QueryClientProvider client={new QueryClient()}>
			<Tokens client={client} t={t} create />
		</QueryClientProvider>,
	);
	const name = await screen.findByLabelText("Token name");
	expect(metadata).toHaveBeenCalledWith(
		"/openapi.json",
		expect.objectContaining({ credentials: "omit", mode: "same-origin" }),
	);
	expect(screen.queryByLabelText("Wallet")).toBeNull();
	expect(
		Array.from(
			screen.getByLabelText<HTMLSelectElement>("Tasks").options,
			(option) => option.value,
		),
	).toEqual(["none", "read"]);
	fireEvent.change(name, {
		target: { value: "Files token" },
	});
	fireEvent.change(screen.getByLabelText("Private files"), {
		target: { value: "write" },
	});
	fireEvent.click(await screen.findByRole("button", { name: t("loadMore") }));
	fireEvent.click(await screen.findByRole("checkbox", { name: "Notes" }));
	fireEvent.change(screen.getByLabelText("Expiration"), {
		target: { value: "never" },
	});
	fireEvent.click(screen.getByRole("button", { name: "Create token" }));
	await waitFor(() =>
		expect(writes).toEqual([
			{
				name: "Files token",
				scopes: ["files:write"],
				buckets: [notesId],
				expires_at: null,
			},
		]),
	);
});
