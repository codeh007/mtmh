window.__ModuleLoader__.load({
	id: "mtmh-cloudflare",
	factory(require) {
		const { createElement } = require("react");
		const {
			IconUserOutlineRegular,
		} = require("@deepseek-ai/dsh-client-ui-primitives/client");
		const name = navigator.language.startsWith("zh") ? "账号" : "Account";
		return {
			inject: ["slots"],
			apply(ctx) {
				ctx.slots.inject("sidebar.footer.action", () =>
					ctx.slots.register(
						{ name: "sidebar.footer.action", id: "mtmh-account" },
						({ wide }) =>
							createElement(
								"a",
								{
									href: "/account",
									"aria-label": name,
									title: name,
									style: {
										display: "flex",
										alignItems: "center",
										gap: ".5rem",
										padding: ".5rem",
										color: "inherit",
									},
								},
								createElement(IconUserOutlineRegular, {
									size: 20,
									"aria-hidden": true,
								}),
								wide ? name : null,
							),
					),
				);
			},
		};
	},
});
