import { test } from "node:test";
import assert from "node:assert/strict";
import { UsageError, escapeData, escapeProperty, parseCommandArgs, printable } from "../lib/cli.mjs";

const SPEC = { options: { base: { value: "git ref" }, skip: { value: "scope", multiple: true }, strict: {} }, maxPositionals: 1 };
const refusal = (args) => {
  try {
    parseCommandArgs(args, SPEC);
  } catch (err) {
    assert.ok(err instanceof UsageError, err.stack);
    return err.message;
  }
  return assert.fail(`accepted ${args.join(" ")}`);
};

test("switches, values, repeated values and positionals are read", () => {
  const { values, positionals } = parseCommandArgs(["dir", "--strict", "--base", "main", "--skip", "a", "--skip", "b c"], SPEC);
  assert.deepEqual({ ...values }, { strict: true, base: "main", skip: ["a", "b c"] });
  assert.deepEqual(positionals, ["dir"]);
});

test("a value starting with one dash is passed on for the command to judge", () => {
  assert.equal(parseCommandArgs(["--base", "-5"], SPEC).values.base, "-5");
});

test("a git ref value starting with a dash is refused", () => {
  const spec = { options: { base: { value: "git ref", gitRef: true } } };
  assert.throws(() => parseCommandArgs(["--base", "-x"], spec), /--base takes a branch or commit, got "-x"/);
});

test("an option the command does not have is refused", () => {
  for (const args of [["--bogus"], ["-x"], ["-strict"], ["--constructor"], ["--toString"], ["--bogus=1"]]) {
    assert.match(refusal(args), /unknown option/, args.join(" "));
  }
});

test("a missing value is refused", () => {
  for (const args of [["--base"], ["--base", "--strict"], ["--base", ""]]) assert.match(refusal(args), /--base needs a value: --base <git ref>/);
});

test("the --name=value form is refused, so the guard sees every option as its own word", () => {
  assert.match(refusal(["--base=main"]), /write --base <git ref> with a space/);
  assert.match(refusal(["--strict=1"]), /write --strict with a space/);
});

test("an extra positional is refused", () => {
  assert.match(refusal(["one", "two"]), /unexpected argument "two"/);
});

test("escapeData encodes percent and line breaks", () => {
  assert.equal(escapeData("a%b\r\nc:d,e"), "a%25b%0D%0Ac:d,e");
});

test("escapeProperty also encodes colon and comma", () => {
  assert.equal(escapeProperty("a%b\nc:d,e"), "a%25b%0Ac%3Ad%2Ce");
});

test("printable shows control characters as visible escapes", () => {
  assert.equal(printable("a\n::error::x\r\x1b\x7f"), "a\\n::error::x\\r\\x1b\\x7f");
  assert.equal(printable("plain name.mjs"), "plain name.mjs");
});
