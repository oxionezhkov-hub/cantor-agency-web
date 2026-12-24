import { strict as assert } from "node:assert";
import test from "node:test";
import {
  addQuestion,
  answerContext,
  diagnosticTime,
  saveDiagnosticWindow,
} from "./ai-setup-model.ts";

test("diagnostic windows use Moscow time and reject invalid dates, past times, and overlaps", () => {
  const startsAt = diagnosticTime("2027-01-21", "10:00")!;
  assert.equal(startsAt, "2027-01-21T07:00:00.000Z");
  assert.equal(diagnosticTime("2027-02-31", "10:00"), null);
  const now = Date.parse("2027-01-21T06:00:00.000Z");
  const original = saveDiagnosticWindow([], { id: "one", startsAt }, now);
  const overlap = diagnosticTime("2027-01-21", "10:15")!;
  assert.throws(() => saveDiagnosticWindow(original, { id: "two", startsAt: overlap }, now));
  assert.throws(() => saveDiagnosticWindow([], { id: "old", startsAt }, now + 86400000));
  assert.deepEqual(saveDiagnosticWindow(original, { id: "one", startsAt: overlap }, now), [
    { id: "one", startsAt: overlap },
  ]);
});

test("questions deduplicate by message and only approved answers are reused without identifiers", () => {
  const question = {
    id: "entry",
    question: " Как записаться? ",
    answer: "",
    source: { leadId: "private-lead", messageId: "m1" },
  };
  const pending = addQuestion([], question);
  assert.equal(pending[0].question, "Как записаться?");
  assert.deepEqual(addQuestion(pending, { ...question, id: "duplicate" }), pending);
  assert.equal(answerContext(pending), "");
  assert.equal(
    answerContext([{ ...pending[0], answer: "Предложить диагностику." }]),
    '{"question":"Как записаться?","approvedAnswer":"Предложить диагностику."}',
  );
});
