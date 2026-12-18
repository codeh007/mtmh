import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-ui-commands/client";
import { readContract, searchEntries } from "./api.js";

export const inject = ["commandUi"];

export function apply(ctx: Context) {
	ctx.effect(
		() =>
			ctx.commandUi.register({
				name: "docs",
				label: () => "开发者文档",
				description: () => "搜索接入指南和 API 操作",
				available: () => true,
				ui: {
					kind: "popupSelect",
					searchLabels: () => ({
						placeholder: "搜索指南、操作名或请求路径",
						empty: "文档暂不可用",
						noResults: "没有匹配的文档",
					}),
					async options(_session, signal) {
						const [guides, operations] = await Promise.all([
							fetch("/docs/search.json", {
								signal,
								credentials: "omit",
								redirect: "error",
								cache: "no-store",
							}).then(async (response) => {
								if (!response.ok)
									throw new Error(`文档索引不可用 (${response.status})`);
								return (await response.json()) as {
									href: string;
									title: string;
									description: string;
								}[];
							}),
							readContract(signal)
								.then(searchEntries)
								.catch(() => []),
						]);
						return [...guides, ...operations].map(
							({ href, title, description }) => ({
								id: href === "/docs" ? "/docs/" : href,
								label: title,
								detail: description,
							}),
						);
					},
					onSelect({ id }) {
						if (id.startsWith("/docs/")) window.open(id, "_blank", "noopener");
					},
				},
			}),
		"mtmh-docs: /docs command",
	);
}
