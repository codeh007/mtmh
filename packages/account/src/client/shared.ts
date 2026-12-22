import { errorCode } from "mtmh-worker-client";
import { en } from "./errors-locale.js";

const codes = Object.keys(en.codes) as (keyof typeof en.codes)[];
export function codeOf(error: unknown) {
	const code = errorCode(error);
	return codes.find((known) => known === code);
}
export function denied(error: unknown) {
	if (
		error &&
		typeof error === "object" &&
		"status" in error &&
		(error.status === 401 || error.status === 403)
	)
		return true;
	return [
		"unauthenticated",
		"forbidden",
		"insufficient_scope",
		"origin_not_allowed",
	].includes(errorCode(error) ?? "");
}

export function readClientLocale() {
	const normalize = (value: string | undefined) => {
		const locale = value?.trim().toLowerCase();
		if (locale === "en") return "en";
		if (locale === "zh" || locale?.startsWith("zh-")) return "zh";
	};
	const cookie = document.cookie
		.split("; ")
		.find((part) => part.startsWith("gomtmui_locale="));
	return (
		normalize(cookie?.slice("gomtmui_locale=".length)) ??
		normalize(navigator.language) ??
		"en"
	);
}
