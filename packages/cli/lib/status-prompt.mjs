// The status words of `sf hook prompt` (issue 97): a message that only reports or acknowledges the state of a task
// ("merged", "done", "plan completed?") gets a reminder that the task has ended. Anything more is a request.

const STATUS_WORD = "(?:merged|done|ok|okay|nice|thanks|thank you|thx|ty|completed|complete|finished|great|cool|lgtm|perfect|shipped)";
const SUBJECT = "(?:(?:the\\s+)?(?:plan|pr|task|story|step)(?:\\s+#?\\d+)?\\s+(?:is\\s+|was\\s+)?)";
const STATUS_MESSAGE = new RegExp(`^${SUBJECT}?${STATUS_WORD}(?:[\\s,]+${STATUS_WORD}){0,2}$`);

export const STATUS_REMINDER =
  "If this message closes a finished task (merged PR, completed plan): the task has ended; answer briefly, do not " +
  "restate parked items, do not offer or start new work. If your last reply asked a question or reached a gate, " +
  "this message answers that question only.";

export function isStatusMessage(prompt) {
  if (typeof prompt !== "string") return false;
  const normalized = prompt
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/\s+/g, " ");
  return STATUS_MESSAGE.test(normalized);
}
