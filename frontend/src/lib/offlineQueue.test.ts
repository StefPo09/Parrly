import assert from "node:assert/strict";
import test from "node:test";

import { isQueueableGroupMutation } from "./offlineQueue";

test("offline queue includes transaction, checklist, and note mutations but not reads or admin actions", () => {
  assert.equal(isQueueableGroupMutation("/api/groups/g1/transactions", "POST"), true);
  assert.equal(isQueueableGroupMutation("/api/groups/g1/transactions/t1", "PUT"), true);
  assert.equal(isQueueableGroupMutation("/api/groups/g1/checklist-items", "POST"), true);
  assert.equal(isQueueableGroupMutation("/api/groups/g1/checklist-items/i1?expected_version=2", "DELETE"), true);
  assert.equal(isQueueableGroupMutation("/api/groups/g1/notes/n1?expected_version=1", "PATCH"), true);
  assert.equal(isQueueableGroupMutation("/api/groups/g1/notes", "GET"), false);
  assert.equal(isQueueableGroupMutation("/api/groups/g1/archive", "POST"), false);
  assert.equal(isQueueableGroupMutation("/api/groups/g1/invite/rotate", "POST"), false);
});
