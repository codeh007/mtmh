import { en } from "./errors-locale.js";

export function errorCode(error: unknown) {
	if (
		error &&
		typeof error === "object" &&
		"code" in error &&
		typeof error.code === "string"
	)
		return error.code;
}

const codes = Object.keys(en.codes) as (keyof typeof en.codes)[];
export const codeOf = (error: unknown) =>
	codes.find((code) => code === errorCode(error));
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
