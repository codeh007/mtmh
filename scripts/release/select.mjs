import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const { GITHUB_OUTPUT, RELEASE_DIR, RELEASE_PACKAGE } = process.env;
const checked = JSON.parse(readFileSync(join(RELEASE_DIR, "checked.json")));
const selected = checked.find(
	({ name, version }) => `${name}@${version}` === RELEASE_PACKAGE,
);
assert(selected, `No checked archive for ${RELEASE_PACKAGE}`);
appendFileSync(
	GITHUB_OUTPUT,
	`package=${JSON.stringify(selected)}\narchive=${join(RELEASE_DIR, selected.file)}\n`,
);
