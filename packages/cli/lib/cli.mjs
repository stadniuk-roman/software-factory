// Command-line parsing and output escaping shared by the sf commands. Zero dependencies.

import { parseArgs } from "node:util";

export class UsageError extends Error {}

// options: { <name>: {} } is a switch, { value: "<what>" } takes a value, multiple: true may repeat, gitRef: true
// refuses a value git would read as an option.
// Only "--name <value>" is read: the guard looks for whole words such as "--runner", so "--name=value" is refused.
export function parseCommandArgs(args, { options = {}, maxPositionals = 0 } = {}) {
  const parseOptions = Object.fromEntries(
    Object.entries(options).map(([name, { value, multiple = false }]) => [name, { type: value ? "string" : "boolean", multiple }]),
  );
  const { values, positionals, tokens } = parseArgs({ args, options: parseOptions, strict: false, allowPositionals: true, tokens: true });
  for (const { kind, name, rawName, value, inlineValue, index } of tokens) {
    if (kind !== "option") continue;
    if (!Object.hasOwn(options, name) || rawName !== `--${name}`) throw new UsageError(`unknown option "${args[index]}".`);
    const { value: placeholder, gitRef } = options[name];
    if (inlineValue) throw new UsageError(`write ${rawName}${placeholder ? ` <${placeholder}>` : ""} with a space, not ${rawName}=<value>.`);
    if (placeholder && (!value || value.startsWith("--"))) throw new UsageError(`${rawName} needs a value: ${rawName} <${placeholder}>.`);
    if (gitRef && value.startsWith("-")) throw new UsageError(`${rawName} takes a branch or commit, got "${value}".`);
  }
  if (positionals.length > maxPositionals) throw new UsageError(`unexpected argument "${positionals[maxPositionals]}".`);
  return { values, positionals };
}

export const escapeData = (text) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

export const escapeProperty = (text) => escapeData(text).replace(/:/g, "%3A").replace(/,/g, "%2C");

// Control characters become visible escapes, so a printed line cannot start a workflow command.
export const printable = (text) =>
  text.replace(/[\x00-\x1f\x7f]/g, (char) => ({ "\n": "\\n", "\r": "\\r", "\t": "\\t" })[char] ?? `\\x${char.charCodeAt(0).toString(16).padStart(2, "0")}`);
