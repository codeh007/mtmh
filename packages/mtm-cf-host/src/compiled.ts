import { parse } from "acorn";
import { ancestor } from "acorn-walk";
import { peers } from "./peers.ts";
import type { Artifact } from "./release.ts";

function inspect(
	source: string,
	sourceType: "script" | "module",
	external?: readonly string[],
) {
	const program = parse(source, { ecmaVersion: "latest", sourceType });
	ancestor(program, {
		ImportExpression() {
			throw new Error("Dynamic imports are unsupported in single-file plugins");
		},
		MetaProperty({ meta }) {
			if (meta.name === "import") throw new Error("Unsupported import.meta");
		},
		Identifier(node, _, parents) {
			if (node.name !== "require") return;
			const call = parents.at(-2);
			if (
				sourceType !== "script" ||
				call?.type !== "CallExpression" ||
				call.callee !== node ||
				call.arguments.length !== 1
			)
				throw new Error("Unsupported runtime require");
			const [arg] = call.arguments;
			if (
				arg.type !== "Literal" ||
				typeof arg.value !== "string" ||
				!arg.value ||
				arg.value.startsWith(".")
			)
				throw new Error("Expected a static external client dependency");
			if (!external?.includes(arg.value))
				throw new Error(`Undeclared client dependency: ${arg.value}`);
		},
	});
	return program.body;
}

export function checkHost(source: string) {
	const names = new Set<string>();
	for (const node of inspect(source, "module")) {
		if (
			node.type === "ImportDeclaration" &&
			!peers.includes(String(node.source.value))
		)
			throw new Error(`Unsupported Host dependency: ${node.source.value}`);
		if (
			node.type === "ExportAllDeclaration" ||
			(node.type === "ExportNamedDeclaration" && node.source)
		)
			throw new Error("Host plugins cannot re-export dependencies");
		if (node.type === "ExportDefaultDeclaration") names.add("default");
		if (node.type !== "ExportNamedDeclaration") continue;
		for (const { exported } of node.specifiers)
			names.add(
				exported.type === "Identifier" ? exported.name : String(exported.value),
			);
		const { declaration } = node;
		if (declaration?.type === "VariableDeclaration") {
			for (const { id } of declaration.declarations) {
				if (id.type !== "Identifier")
					throw new Error("Unsupported destructured Host export");
				names.add(id.name);
			}
		} else if (declaration) names.add(declaration.id.name);
	}
	if (names.has("TYPERT") || (!names.has("apply") && !names.has("default")))
		throw new Error(
			"Expected a compiled ESM Host plugin exporting apply or default without TYPERT",
		);
}

export function checkClient(
	source: string,
	{ name, external }: Pick<Artifact, "name" | "external">,
) {
	const invalid = new Error(
		`Expected a single-file DSH client registration for ${name}`,
	);
	const statements = inspect(source, "script", external);
	const [statement] = statements;
	if (
		statements.length !== 1 ||
		statement.type !== "ExpressionStatement" ||
		statement.expression.type !== "CallExpression"
	)
		throw invalid;
	const { callee, arguments: args } = statement.expression;
	const [registration] = args;
	if (
		args.length !== 1 ||
		registration.type !== "ObjectExpression" ||
		source.slice(callee.start, callee.end) !== "window.__ModuleLoader__.load"
	)
		throw invalid;
	const keys = new Set(["id", "factory", "meta", "deps"]);
	for (const prop of registration.properties) {
		if (prop.type !== "Property" || prop.computed || prop.kind !== "init")
			throw invalid;
		const { value } = prop;
		const key =
			prop.key.type === "Identifier"
				? prop.key.name
				: prop.key.type === "Literal"
					? String(prop.key.value)
					: "";
		if (!keys.delete(key)) throw invalid;
		if (key === "id" && (value.type !== "Literal" || value.value !== name))
			throw invalid;
		if (
			key === "deps" &&
			(value.type !== "ArrayExpression" || value.elements.length)
		)
			throw invalid;
		if (key === "factory") {
			if (
				value.type !== "ArrowFunctionExpression" &&
				value.type !== "FunctionExpression"
			)
				throw invalid;
			const [param] = value.params;
			if (
				value.async ||
				value.generator ||
				value.params.length > 1 ||
				(param && (param.type !== "Identifier" || param.name !== "require"))
			)
				throw invalid;
		}
	}
	if (keys.has("id") || keys.has("factory")) throw invalid;
}
