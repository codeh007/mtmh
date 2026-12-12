import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionsHref, parseConnections } from "mtmh-connections/navigation";

const id = "5cfad650-84f2-4d03-8b88-a5a377a35cbd";
const parse = (search) => parseConnections(new URLSearchParams(search));

test("opens canonical account and OAuth return links", () => {
	assert.equal(connectionsHref(), "/harness/?panel=connections");
	assert.equal(
		connectionsHref({ connection: id }),
		`/harness/?panel=connections&connection=${id}`,
	);
	assert.deepEqual(parse(`panel=connections&connection=${id}`), {
		connection: id,
	});
	assert.deepEqual(parse("panel=connections&result=connection_state_invalid"), {
		result: "connection_state_invalid",
	});
	assert.deepEqual(
		parse("panel=connections&installation_id=12&setup_action=update"),
		{},
	);
});

test("does not interpret non-Connections or invalid callback queries as a panel view", () => {
	for (const search of [
		"panel=tasks",
		"panel=connections&connection=invalid",
		`panel=connections&connection=${id}&result=failed`,
		"panel=connections&result=unknown",
		"panel=connections&installation_id=0&setup_action=install",
	])
		assert.equal(parse(search), null);
});
