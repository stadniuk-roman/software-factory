#!/usr/bin/env node
// Claude Code UserPromptSubmit hook (wired in .claude/settings.json). Zero dependencies.
//
// When the human's message is a bare status word ("merged", "done", "completed?"), it adds a one-line reminder that
// the task has ended, so the agent does not restate parked items or offer new work. Never blocks: any other message,
// or input it cannot read, exits 0 with no output.

import { readFileSync } from "node:fs";
import { isatty } from "node:tty";
import { STATUS_REMINDER, isStatusMessage } from "../lib/status-prompt.mjs";

let prompt;
if (!isatty(0)) {
  try {
    prompt = JSON.parse(readFileSync(0, "utf8"))?.prompt;
  } catch {}
}

if (isStatusMessage(prompt)) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: STATUS_REMINDER } }));
}
process.exit(0);
