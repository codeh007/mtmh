import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-client-locale/client";
import type {} from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import { appServicesPanel } from "../navigation.js";
import type {} from "../session.js";
import { messages, ns } from "./locale.js";
import { Panel } from "./panel.js";
import { createNavigation } from "./panel-navigation.js";

export const inject = ["slots", "locale", "layout"];

export function apply(ctx: Context) {
	ctx.effect(() => ctx.locale.register(ns, messages));
	ctx.inject(["gomtmAppServices"], (scope) => {
		const host = scope.gomtmAppServices;
		scope.slots.inject("main", function* () {
			const navigation = createNavigation(scope.layout);
			yield scope.slots.register(
				{ name: "main", key: appServicesPanel, locale: ns },
				({ t }) => (
					<Panel
						host={host}
						t={t}
						navigation={navigation}
						language={scope.locale.getSnapshot().active}
					/>
				),
			);
			yield navigation.start();
		});
	});
}
