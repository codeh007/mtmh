import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { createTranslator } from "use-intl/core";
import { afterEach, expect, it } from "vitest";
import type { CreateTokenBody } from "../src/client/developer-api.js";
import { Tokens } from "../src/client/tokens.js";
import { en } from "../src/client/tokens-locale.js";
import { developerApi } from "./developer-api-fixture.js";

const t = createTranslator({ locale: "en", messages: en });

afterEach(cleanup);

it("grants a files token access to only the selected bucket", async () => {
	const notesId = `b${"b".repeat(20)}`;
	const writes: CreateTokenBody[] = [];
	const client = developerApi({
		async listBuckets(cursor) {
			const createdAt = "2026-01-01T00:00:00.000Z";
			const secondPage = cursor === "next-buckets";
			return {
				buckets: secondPage
					? [{ id: notesId, name: "Notes", createdAt }]
					: [{ id: `b${"a".repeat(20)}`, name: "Photos", createdAt }],
				nextCursor: secondPage ? null : "next-buckets",
			};
		},
		async createToken(body) {
			writes.push(body);
			throw { code: "invalid_request" };
		},
	});

	render(
		<QueryClientProvider client={new QueryClient()}>
			<Tokens
				client={client}
				t={t}
				scopes={["files:read", "files:write"]}
				create
			/>
		</QueryClientProvider>,
	);
	fireEvent.change(screen.getByLabelText("Token name"), {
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
