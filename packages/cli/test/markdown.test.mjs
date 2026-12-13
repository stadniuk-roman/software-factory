import { test } from "node:test";
import assert from "node:assert/strict";
import { tableRows, frontMatter } from "../lib/markdown.mjs";

test("tableRows drops the header and separator and trims cells", () => {
  const text = "| A | B |\n|---|---|\n|  x |  y |\n| z | w |\n";
  assert.deepEqual(tableRows(text), [["x", "y"], ["z", "w"]]);
});

test("tableRows keeps escaped pipes inside a cell", () => {
  const text = "| A | B |\n|---|---|\n| x | `a\\|b` |\n";
  assert.deepEqual(tableRows(text), [["x", "`a\\|b`"]]);
});

test("tableRows reads only the first table and ignores prose around it", () => {
  const text = "intro\n\n| A |\n|---|\n| x |\n\ntext\n\n| C |\n|---|\n| later |\n";
  assert.deepEqual(tableRows(text), [["x"]]);
});

test("tableRows returns no rows when there is no table", () => {
  assert.deepEqual(tableRows("just text\n"), []);
});

test("frontMatter reads key/value pairs of the leading block", () => {
  const text = "---\nname: feature\ndescription: Build a thing: carefully\nlast-reviewed: 2026-10-17\n---\n# Body\n";
  assert.deepEqual(frontMatter(text), {
    name: "feature",
    description: "Build a thing: carefully",
    "last-reviewed": "2026-10-17",
  });
});

test("frontMatter is null without a leading block, and a later --- is not front matter", () => {
  assert.equal(frontMatter("# Title\n\n---\nname: x\n---\n"), null);
  assert.equal(frontMatter("no front matter\n"), null);
});

test("frontMatter tolerates CRLF line endings", () => {
  assert.equal(frontMatter("---\r\nname: a\r\n---\r\nbody\r\n").name, "a");
});

test("frontMatter drops one pair of surrounding quotes from a value", () => {
  const fields = frontMatter("---\nname: \"feature\"\ndescription: 'Build: a thing'\nmixed: \"open\n---\n");
  assert.equal(fields.name, "feature");
  assert.equal(fields.description, "Build: a thing");
  assert.equal(fields.mixed, "\"open");
});
