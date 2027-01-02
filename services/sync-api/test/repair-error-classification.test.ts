import { describe, expect, it } from "bun:test";
import {
	canonicalJson,
	sha256Base64Url,
	stableDocumentId,
	wrapCanonicalBody,
	type CanonicalContentBody,
} from "../src/canonical-content";
import { HubStore, INVALID_OPS_PREFIX, REPAIR_AUTHORITY_ERROR } from "../src/store";
import { CLIENT_CLOSED_REQUEST_ERROR, SYNC_HUB_BUSY_ERROR } from "../src/user-queue";

// repairContent() classifies its own failures. A malformed repair request is a
// client refusal (409); a transient store failure (lock timeout, busy queue,
// closed connection) must stay an exception so handleOriginRepair's mapHubError
// answers a retryable 503 (or 499) instead of a permanent "invalid repair
// request".

async function validRepairOp(deviceId = "dev-a") {
	const payload = {
		created_at: "2026-07-20T12:34:56.789Z",
		created_at_epoch: "1784550896789",
		memory_session_id: "memory-test",
		project: "/test/project",
		type: "discovery",
		text: "observation 7",
	};
	const body: CanonicalContentBody = {
		body_schema_version: 1,
		deleted: false,
		deleted_at: null,
		entity_rev: "9",
		id: await stableDocumentId("observation", deviceId, "7"),
		kind: "observation",
		mutation: null,
		origin_device_id: deviceId,
		origin_local_id: "7",
		payload,
		payload_schema_version: 2,
		payload_sha256: await sha256Base64Url(canonicalJson(payload)),
	};
	return wrapCanonicalBody(body);
}

function runRepair(store: HubStore, op: unknown, deviceId = "dev-a") {
	const request = {
		repair_id: "repair_test_abcdefghijklmnop",
		expected_epoch: "1",
		expected_head: null,
		op,
	};
	return store.repairContent("user-1", deviceId, request as never, "dev-name");
}

describe("sync-api repairContent failure classification", () => {
	it("keeps a malformed canonical wrapper as an invalid_ops refusal", async () => {
		const store = Object.create(HubStore.prototype) as HubStore;
		const result = await runRepair(store, { body: "not json", operation_sha256: "x" });
		expect(result).toEqual({ refused: true, error: expect.stringContaining(INVALID_OPS_PREFIX) });
	});

	it("keeps an origin-authority violation as a refusal carrying repair_origin_required", async () => {
		const store = Object.create(HubStore.prototype) as HubStore;
		const op = await validRepairOp("dev-b");
		const result = await runRepair(store, op, "dev-a");
		expect(result).toEqual({ refused: true, error: expect.stringContaining(REPAIR_AUTHORITY_ERROR) });
	});

	it("rethrows a transient store failure from pushOps so mapHubError can answer 503", async () => {
		const store = Object.create(HubStore.prototype) as HubStore;
		const realPushOps = Object.getOwnPropertyDescriptor(HubStore.prototype, "pushOps");
		expect(realPushOps).toBeDefined();
		(store as unknown as { pushOps: () => never }).pushOps = () => {
			throw new Error(SYNC_HUB_BUSY_ERROR);
		};
		const op = await validRepairOp();
		await expect(runRepair(store, op)).rejects.toThrow(SYNC_HUB_BUSY_ERROR);
	});

	it("rethrows a closed-client failure from pushOps so mapHubError can answer 499", async () => {
		const store = Object.create(HubStore.prototype) as HubStore;
		(store as unknown as { pushOps: () => never }).pushOps = () => {
			throw new Error(CLIENT_CLOSED_REQUEST_ERROR);
		};
		const op = await validRepairOp();
		await expect(runRepair(store, op)).rejects.toThrow(CLIENT_CLOSED_REQUEST_ERROR);
	});
});
