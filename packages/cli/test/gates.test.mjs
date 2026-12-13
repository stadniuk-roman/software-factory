import { test } from "node:test";
import assert from "node:assert/strict";
import { findBarLowering, BLOCKING_RULES } from "../lib/gates.mjs";

const file = (path, { status = "modified", added = [], removed = [] } = {}) => ({
  path,
  status,
  added: added.map((text, index) => ({ line: index + 1, text })),
  removed: removed.map((text, index) => ({ line: index + 1, text })),
});
const rules = (...files) => findBarLowering(files).map((finding) => finding.rule);

test("deleting a test file is flagged; deleting source or docs is not", () => {
  assert.deepEqual(rules(file("test/a.test.mjs", { status: "deleted" })), ["test-deleted"]);
  assert.deepEqual(rules(file("src/a.mjs", { status: "deleted" })), []);
  assert.deepEqual(rules(file("docs/a.md", { status: "deleted" })), []);
});

test("skip and only markers added to tests are flagged", () => {
  const cases = [
    ["test/a.test.js", 'it.skip("x", () => {});'],
    ["test/a.test.js", 'describe.only("x", () => {});'],
    ["test/a.test.js", 'xit("x", () => {});'],
    ["test/a.test.js", 'xdescribe("x", () => {});'],
    ["test/a.test.mjs", 'test("x", { skip: true }, () => {});'],
    ["src/test/java/FooTest.java", "@Disabled"],
    ["tests/test_a.py", "@pytest.mark.skip(reason='later')"],
    ["pkg/a_test.go", "t.Skip(\"later\")"],
    ["pkg/a_test.go", "t.Skipf(\"later %d\", 1)"],
    ["test/a.test.js", 'fit("x", () => {});'],
    ["test/a.test.js", 'describe.skip.each([1])("x", () => {});'],
    ["tests/test_a.py", "@pytest.mark.xfail"],
  ];
  for (const [path, line] of cases) assert.deepEqual(rules(file(path, { added: [line] })), ["test-skipped"], `${path}: ${line}`);
});

test("skip markers are ignored outside test files and when removed or merely similar", () => {
  assert.deepEqual(rules(file("src/a.js", { added: ["list.only(1)"] })), []);
  assert.deepEqual(rules(file("test/a.test.js", { removed: ['it.skip("x", () => {});'] })), []);
  assert.deepEqual(rules(file("tests/test_model.py", { added: ["model.fit(x, y)"] })), []);
  assert.deepEqual(rules(file("test/a.test.js", { added: ["const skipped = items.skipped(2);", 'it("only the first", () => {});'] })), []);
});

test("removing or changing an assertion is flagged when the subject did not change", () => {
  const removed = file("test/a.test.mjs", { removed: ["  assert.equal(add(1, 2), 3);"] });
  assert.deepEqual(rules(removed), ["assertion-removed"]);
  const edited = file("test/a.test.mjs", { removed: ["  expect(total).toBe(3);"], added: ["  expect(total).toBe(4);"] });
  assert.deepEqual(rules(edited), ["assertion-removed"]);
});

test("an assertion edit is allowed when the subject file changed too", () => {
  const test = file("test/a.test.mjs", { removed: ["  assert.equal(add(1, 2), 3);"], added: ["  assert.equal(add(1, 2), 4);"] });
  assert.deepEqual(rules(test, file("scripts/a.mjs", { added: ["export const add = 1;"] })), []);
  assert.deepEqual(rules(test, file("pkg/a.go", { added: ["x"] })), []);
});

test("subject lookup maps foo_test.go and test_foo.py to foo and ignores docs and other tests", () => {
  assert.deepEqual(rules(file("pkg/foo_test.go", { removed: ["\tt.Errorf(\"x\")"] }), file("pkg/foo.go", { added: ["x"] })), []);
  assert.deepEqual(rules(file("tests/test_foo.py", { removed: ["    assert x == 1"] }), file("src/foo.py", { added: ["x"] })), []);
  assert.deepEqual(rules(file("test/foo.test.js", { removed: ["assert(x)"] }), file("docs/foo.md", { added: ["x"] })), ["assertion-removed"]);
  assert.deepEqual(rules(file("test/foo.test.js", { removed: ["assert(x)"] }), file("test/foo.spec.js", { added: ["x"] })), ["assertion-removed"]);
});

test("bare python and rust assertions count as assertions", () => {
  assert.deepEqual(rules(file("tests/test_a.py", { removed: ["    assert x == 1"] })), ["assertion-removed"]);
  assert.deepEqual(rules(file("tests/a.rs", { removed: ["    assert_eq!(a, 1);"] })), ["assertion-removed"]);
  assert.deepEqual(rules(file("src/test/java/FooTest.java", { removed: ["assertEquals(1, x);"] }), file("src/main/java/Foo.java", { added: ["x"] })), []);
});

test("removing a non-assertion line, adding assertions, or a comment mentioning expect is not flagged", () => {
  assert.deepEqual(rules(file("test/a.test.js", { removed: ["const input = 1;", "// we expect this to be fast"] })), []);
  assert.deepEqual(rules(file("test/a.test.js", { added: ["assert.equal(a, 1);"] })), []);
});

test("lowering or removing a coverage threshold is flagged", () => {
  assert.deepEqual(rules(file("jest.config.js", { removed: ["    branches: 80,"], added: ["    branches: 70,"] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("package.json", { removed: ['      "lines": 90'], added: ['      "lines": 60'] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file(".coveragerc", { removed: ["fail_under = 90"], added: ["fail_under = 80"] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("pyproject.toml", { removed: ["fail_under = 90"] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("package.json", { removed: ['"test": "nyc --check-coverage --fail-under=90 mocha"'], added: ['"test": "nyc --check-coverage --fail-under=70 mocha"'] })), ["coverage-lowered"]);
});

test("raising a threshold or touching unrelated numbers is not flagged", () => {
  assert.deepEqual(rules(file("jest.config.js", { removed: ["    branches: 80,"], added: ["    branches: 90,"] })), []);
  assert.deepEqual(rules(file("src/limits.ts", { removed: ["  lines: 80,"], added: ["  lines: 10,"] })), []);
  assert.deepEqual(rules(file("package.json", { removed: ['  "version": "1.0.0",'], added: ['  "version": "1.1.0",'] })), []);
  assert.deepEqual(rules(file("package.json", { removed: ['    "max-lines": 300'], added: ['    "max-lines": 200'] })), []);
});

test("eslint-disable comments and rules switched off are flagged", () => {
  assert.deepEqual(rules(file("src/a.js", { added: ["// eslint-disable-next-line no-console"] })), ["lint-disabled"]);
  assert.deepEqual(rules(file(".eslintrc.json", { added: ['    "no-console": "off"'] })), ["lint-disabled"]);
  assert.deepEqual(rules(file("eslint.config.js", { added: ["      'no-console': 0,"] })), ["lint-disabled"]);
});

test("enabling lint rules, removing disables and prose about eslint-disable are not flagged", () => {
  assert.deepEqual(rules(file(".eslintrc.json", { added: ['    "no-console": "error"'] })), []);
  assert.deepEqual(rules(file("src/a.js", { removed: ["// eslint-disable-next-line no-console"] })), []);
  assert.deepEqual(rules(file("docs/lint.md", { added: ["Avoid eslint-disable comments."] })), []);
});

test("weakening a workflow is flagged", () => {
  const workflow = ".github/workflows/ci.yml";
  assert.deepEqual(rules(file(workflow, { added: ["        continue-on-error: true"] })), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { added: ["    if: false"] })), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { added: ["      - if: false"] })), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { added: ["      - run: npm test || true"] })), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { removed: ["      - run: npm test"] })), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { status: "deleted", removed: ["name: ci"] })), ["workflow-weakened", "gate-integrity"]);
});

test("editing a workflow step or adding steps is not flagged", () => {
  const workflow = ".github/workflows/ci.yml";
  assert.deepEqual(rules(file(workflow, { removed: ["      - run: npm test"], added: ["      - run: npm run test:ci"] })), ["gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { added: ["        continue-on-error: false", "      - uses: actions/checkout@v4"] })), ["gate-integrity"]);
  assert.deepEqual(rules(file("scripts/ci.yml", { added: ["continue-on-error: true"] })), []);
});

test("removing a TESTING.md command row is flagged; editing one or removing prose is not", () => {
  const row = "| Lint | `npm run lint` |";
  assert.deepEqual(rules(file("docs/TESTING.md", { removed: [row] })), ["testing-row-removed", "testing-row-changed"]);
  assert.deepEqual(rules(file("docs/TESTING.md", { removed: [row], added: ["| Lint | `pnpm lint` |"] })), ["testing-row-changed"]);
  assert.deepEqual(rules(file("docs/TESTING.md", { removed: ["Agents run these commands.", "|---|---|"] })), []);
});

test("the mechanical rules block at any tier and the heuristic ones do not", () => {
  assert.deepEqual([...BLOCKING_RULES].sort(), ["coverage-lowered", "gate-integrity", "test-deleted", "test-skipped", "testing-row-changed", "testing-row-removed", "workflow-weakened"]);
  assert.ok(!BLOCKING_RULES.has("assertion-removed") && !BLOCKING_RULES.has("lint-disabled"));
});

test("findings carry file, line and a remediation message", () => {
  const [finding] = findBarLowering([file("test/a.test.js", { added: ["x", 'it.skip("y", () => {});'] })]);
  assert.equal(finding.file, "test/a.test.js");
  assert.equal(finding.line, 2);
  assert.match(finding.message, /Re-enable the test or fix the code it covers/);
});

test("known gap: an assertion weakened in a test whose subject also changed", { todo: "needs semantic comparison" }, () => {
  const weakened = file("test/a.test.mjs", { removed: ["  assert.equal(add(1, 2), 3);"], added: ["  assert.ok(add(1, 2));"] });
  assert.deepEqual(rules(weakened, file("scripts/a.mjs", { added: ["x"] })), ["assertion-removed"]);
});

test("a very long adversarial line is skipped quickly", () => {
  const adversarial = "a-".repeat(50000);
  const started = Date.now();
  const findings = findBarLowering([
    file("package.json", { added: [adversarial], removed: [adversarial] }),
    file(".eslintrc.json", { added: [adversarial] }),
  ]);
  assert.deepEqual(findings, []);
  assert.ok(Date.now() - started < 500);
});

test("skip detection is anchored to test callers", () => {
  const skipped = ["const s = it.skip;", 'test.todo("x");', 'test("x", { todo: "later" }, () => {});', "it['skip']('x', () => {});", "  fit ('x', () => {});", "await fit(x)"];
  for (const line of skipped) assert.deepEqual(rules(file("test/a.test.js", { added: [line] })), ["test-skipped"], line);
  const clean = ["stream.skip(1);", "items.only(1);", "source.pipe(skip(1));", "model.fit(x);", 'const fixture = { skip: "ls" };', 'it("x", { skip: false }, () => {});'];
  for (const line of clean) assert.deepEqual(rules(file("test/a.test.js", { added: [line] })), [], line);
});

test("coverage: CLI flags with spaces, comments, scoped keys and a dropped --check-coverage", () => {
  const script = (flags) => `"test": "nyc ${flags} mocha"`;
  assert.deepEqual(rules(file("package.json", { removed: [script("--lines 90")], added: [script("--lines 70")] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("package.json", { removed: [script("--fail-under 70")], added: [script("--fail-under 60")] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("package.json", { removed: ['"lines": 90'], added: ['// "lines": 90'] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file(".coveragerc", { removed: ["fail_under = 90"], added: ["# fail_under = 90"] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("codecov.yml", { removed: ["      target: 90"], added: ["      target: 80"] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("jest.config.js", { removed: ["  coverageThreshold: 90,"], added: ["  coverageThreshold: 50,"] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("package.json", { removed: ['"target": 90'], added: ['"target": 10'] })), []);
  assert.deepEqual(rules(file("package.json", { removed: ['"threshold": 90'], added: ['"threshold": 10'] })), []);
  assert.deepEqual(rules(file("vite.config.ts", { removed: ["  threshold: 90,"], added: ["  threshold: 10,"] })), []);
  assert.deepEqual(rules(file("package.json", { removed: ["lines 90 is a note"], added: ["lines 10 is a note"] })), []);
  assert.deepEqual(rules(file("package.json", { removed: [script("--check-coverage")], added: ['"test": "mocha"'] })), ["coverage-lowered"]);
  assert.deepEqual(rules(file("package.json", { removed: [script("--check-coverage")], added: [script("--check-coverage")] })), []);
});

test("coverage-ignore pragmas are flagged and option keys in eslint config are not", () => {
  for (const line of ["/* istanbul ignore next */", "/* c8 ignore start */", "x = 1  # pragma: no cover", "import x  # noqa", "// @ts-ignore", "// @ts-nocheck"]) {
    assert.deepEqual(rules(file("src/a.ts", { added: [line] })), ["lint-disabled"], line);
  }
  assert.deepEqual(rules(file("docs/a.md", { added: ["Use @ts-ignore sparingly."] })), []);
  for (const line of ['    "timeout": 0', '    "max-lines": 0', '  ecmaVersion: 0,', '    "version": 0']) {
    assert.deepEqual(rules(file(".eslintrc.json", { added: [line] })), [], line);
  }
  assert.deepEqual(rules(file(".eslintrc.json", { added: ['    "no-console": ["off"]'] })), ["lint-disabled"]);
});

test("workflow: quoted false, comments, no-op commands and removed commands inside a run block", () => {
  const workflow = ".github/workflows/ci.yml";
  assert.deepEqual(rules(file(workflow, { added: ["    if: 'false'  # temporarily"] })), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { added: ['    continue-on-error: "false"'] })), ["gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { added: ["    # continue-on-error: true"] })), []);
  for (const line of ["      - run: true", "      - run: exit 0", '      - run: echo "tests later"', "          exit 0", "          set +e"]) {
    assert.deepEqual(rules(file(workflow, { added: [line] })), ["workflow-weakened", "gate-integrity"], line);
  }
  assert.deepEqual(rules(file(workflow, { removed: ["          npm run lint", "          npm test"], added: ["          npm test"] })), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { removed: ["          npm test"], added: ["          npm test"] })), ["gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { removed: ["          echo building"], added: [] })), ["gate-integrity"]);
});

test("TESTING.md rows: no-op commands, moves and case-insensitive path", () => {
  assert.deepEqual(rules(file("docs/TESTING.md", { removed: ["| Lint | `npm run lint` |"], added: ["| Lint | `true` |"] })), ["testing-row-removed", "testing-row-changed"]);
  assert.deepEqual(rules(file("docs/TESTING.md", { removed: ["| Lint | `npm run lint` |"], added: ["| Lint | `echo skipped` |"] })), ["testing-row-removed", "testing-row-changed"]);
  assert.deepEqual(rules(file("docs/Testing.md", { removed: ["| Lint | `npm run lint` |"] })), ["testing-row-removed", "testing-row-changed"]);
  assert.deepEqual(rules(file("docs/TESTING.md", { removed: ["| Lint | `npm run lint`"] })), ["testing-row-removed", "testing-row-changed"]);
  assert.deepEqual(rules(file("docs/TESTING.md", { removed: ["| Lint | `npm run lint` |"], added: ["| Style | `npm run lint` |"] })), ["testing-row-changed"]);
});

test("assertions: reindented lines, assertions.push and pytest.raises", () => {
  assert.deepEqual(rules(file("test/a.test.js", { removed: ["    assert.equal(a, 1);"], added: ["  assert.equal(a, 1);"] })), []);
  assert.deepEqual(rules(file("test/a.test.js", { removed: ["  assertions.push(1);"] })), []);
  assert.deepEqual(rules(file("tests/test_a.py", { removed: ["    with pytest.raises(ValueError):"] })), ["assertion-removed"]);
});

test("a removed workflow trigger or an added paths-ignore needs the owner's gate approval", () => {
  const workflow = ".github/workflows/ci.yml";
  assert.deepEqual(rules(file(workflow, { removed: ["  pull_request:"] })), ["gate-integrity"]);
  assert.deepEqual(rules(file(workflow, { added: ["    paths-ignore: ['**']"] })), ["gate-integrity"]);
});

test("a skip marker padded with a very long line is still found in the first 8 KB", () => {
  const padded = `it.skip("x", () => {}); // ${"x".repeat(20000)}`;
  assert.deepEqual(rules(file("test/a.test.js", { added: [padded] })), ["test-skipped"]);
});

test("workflow steps that only print are flagged; echo used for real work is not", () => {
  const stepRules = (text) => rules(file(".github/workflows/ci.yml", { added: [text] }));
  assert.deepEqual(stepRules("      - run: echo skipping"), ["workflow-weakened", "gate-integrity"]);
  assert.deepEqual(stepRules('      - run: echo "v=1" >> "$GITHUB_OUTPUT"'), ["gate-integrity"]);
  assert.deepEqual(stepRules('      - run: echo "$X" | tee out'), ["gate-integrity"]);
  assert.deepEqual(stepRules('      - run: echo "done" && npm test'), ["gate-integrity"]);
});

// The fixture's doc-gardening.yml is excluded: its best-effort "|| true" copies are deliberate.
test("shipped template files do not trip their own gates", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join, relative } = await import("node:path");
  const templateRoot = new URL("../../cli/test/fixtures/harness-project/", import.meta.url).pathname;
  const commandsRoot = new URL("../../cli/commands/", import.meta.url).pathname;
  const libRoot = new URL("../lib/", import.meta.url).pathname;
  const listFiles = (dir) =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? listFiles(full) : [full];
    });
  const asAdded = (publishedPath, absolute) =>
    file(publishedPath, { status: "added", added: readFileSync(absolute, "utf8").split("\n") });
  const entries = [
    ...listFiles(commandsRoot).map((abs) => asAdded(`scripts/${relative(commandsRoot, abs)}`, abs)),
    ...listFiles(libRoot).map((abs) => asAdded(`scripts/lib/${relative(libRoot, abs)}`, abs)),
    ...listFiles(join(templateRoot, ".github/workflows"))
      .filter((abs) => /\.ya?ml$/.test(abs) && !abs.endsWith("doc-gardening.yml"))
      .map((abs) => asAdded(`.github/workflows/${relative(join(templateRoot, ".github/workflows"), abs)}`, abs)),
    asAdded("docs/TESTING.md", join(templateRoot, "docs/TESTING.md")),
  ];
  for (const entry of entries) {
    const expected = entry.path.startsWith(".github/") ? ["gate-integrity"] : [];
    assert.deepEqual(rules(entry), expected, `${entry.path} trips its own gates`);
  }
});

test("a removed sf verify or sf check line in a workflow run block is flagged", () => {
  const workflow = ".github/workflows/harness-check.yml";
  for (const line of ["          pnpm exec sf verify --strict", "          npx --no-install sf check gates --base origin/main", '          node "packages/cli/bin/sf.mjs" check docs']) {
    assert.deepEqual(rules(file(workflow, { removed: [line] })), ["workflow-weakened", "gate-integrity"], line);
  }
});

test("removed sf scan-secrets lines are flagged, comment lines are not", () => {
  const workflow = ".github/workflows/harness-check.yml";
  const flagged = ["workflow-weakened", "gate-integrity"];
  for (const command of ["scan-secrets --diff origin/main"]) {
    assert.deepEqual(rules(file(workflow, { removed: [`          pnpm exec sf ${command}`] })), flagged, command);
    assert.deepEqual(rules(file(workflow, { removed: [`        run: pnpm exec sf ${command}`], added: ["        run: ls"] })), flagged, command);
    assert.deepEqual(rules(file(workflow, { removed: [`        run: pnpm exec sf ${command}`], added: [`        run: npx --no-install sf ${command}`] })), ["gate-integrity"], command);
  }
  assert.deepEqual(rules(file(workflow, { removed: ["      # run pnpm exec sf verify before merging", "      # npm test"] })), []);
});
