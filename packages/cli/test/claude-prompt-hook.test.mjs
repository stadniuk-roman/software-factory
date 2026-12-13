// sf hook prompt (issue 97) on recorded human messages (test/fixtures/status-prompts/prompts.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFileSync } from "node:fs";
import { SF_BIN, makeTempDir, runNode } from "./helpers.mjs";
import { STATUS_REMINDER, isStatusMessage } from "../lib/status-prompt.mjs";

const PROMPTS = JSON.parse(readFileSync(path.join(import.meta.dirname, "fixtures", "status-prompts", "prompts.json"), "utf8"));

const promptHook = (input) => {
  const dir = makeTempDir();
  return runNode(SF_BIN, { cwd: dir, args: ["hook", "prompt"], input, env: { CLAUDE_PROJECT_DIR: dir } });
};

const submitted = (prompt) =>
  JSON.stringify({ session_id: "status-fixture", cwd: "/tmp", hook_event_name: "UserPromptSubmit", prompt });

test("a bare status word after a task is recognized", () => {
  for (const prompt of PROMPTS.status) assert.equal(isStatusMessage(prompt), true, prompt);
});

test("a message that asks for something is not a status word", () => {
  for (const prompt of PROMPTS.request) assert.equal(isStatusMessage(prompt), false, prompt);
  for (const value of [undefined, null, 42, {}]) assert.equal(isStatusMessage(value), false, String(value));
});

test("sf hook prompt adds the reminder to a status word", () => {
  const res = promptHook(submitted("plan completed?"));
  assert.equal(res.status, 0, res.output);
  const output = JSON.parse(res.stdout).hookSpecificOutput;
  assert.equal(output.hookEventName, "UserPromptSubmit");
  assert.equal(output.additionalContext, STATUS_REMINDER);
  assert.match(STATUS_REMINDER, /the task has ended; answer briefly, do not restate parked items, do not offer or start new work/);
  assert.match(STATUS_REMINDER, /asked a question or reached a gate, this message answers that question only/);
});

test("sf hook prompt stays silent on a request and never blocks", () => {
  for (const input of [submitted("merged, now start step 21"), "not json", "", JSON.stringify([1])]) {
    const res = promptHook(input);
    assert.equal(res.status, 0, res.output);
    assert.equal(res.stdout, "", input);
  }
});
