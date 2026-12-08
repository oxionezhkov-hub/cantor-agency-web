import test from "node:test";
import assert from "node:assert/strict";
import { messageContinuation } from "./cabinet-import-progress.mjs";

const at = (...ids) => ids.map((id) => ({ id }));

test("complete history refresh stops at its known newest message", () => {
  assert.equal(
    messageContinuation({
      page: 0,
      items: at("new", "saved"),
      pageSize: 25,
      completeHead: "saved",
      more: true,
    }),
    null,
  );
  assert.deepEqual(
    messageContinuation({
      page: 0,
      items: at("new"),
      pageSize: 25,
      completeHead: "saved",
      more: true,
    }),
    { page: 1, resume: null },
  );
});

test("resuming older history verifies the saved tail before skipping pages", () => {
  const jump = messageContinuation({
    page: 0,
    items: at("new", "head"),
    pageSize: 25,
    saved: { count: 100, head: "head", tail: "tail" },
    more: true,
  });
  assert.deepEqual(jump, { page: 4, resume: { tail: "tail" } });
  assert.deepEqual(
    messageContinuation({ ...jump, items: at("later", "tail", "older"), pageSize: 25, more: true }),
    { page: 5, resume: null },
  );
  assert.deepEqual(
    messageContinuation({ ...jump, items: at("shifted"), pageSize: 25, more: false }),
    { page: 1, resume: null },
  );
});
