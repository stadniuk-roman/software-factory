import { test } from "node:test";
import assert from "node:assert/strict";
import { splitCommand, maskQuotedText, parseCommand } from "../lib/shell.mjs";

test("splitCommand splits on shell operators and keeps quoted words whole", () => {
  assert.deepEqual(splitCommand(`npm test && git commit -m "a && b" ; echo 'x|y' | tee out.txt 2>&1`), [
    { words: ["npm", "test"], redirects: [] },
    { words: ["git", "commit", "-m", "a && b"], redirects: [] },
    { words: ["echo", "x|y"], redirects: [] },
    { words: ["tee", "out.txt"], redirects: [], pipedFrom: true },
  ]);
  assert.deepEqual(splitCommand("echo hi >> log.txt"), [{ words: ["echo", "hi"], redirects: ["log.txt"] }]);
  assert.deepEqual(splitCommand("echo $(cat .env)"), [
    { words: ["echo", "$"], redirects: [] },
    { words: ["cat", ".env"], redirects: [] },
  ]);
});

test("splitCommand skips comments, joins continued lines and keeps the program first", () => {
  assert.deepEqual(splitCommand("git push \\\n origin main # comment"), [
    { words: ["git", "push", "origin", "main"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("< in.txt sort > out.txt"), [{ words: ["sort", "in.txt"], redirects: ["out.txt"] }]);
  assert.deepEqual(splitCommand('echo "a $(cat .env) b"'), [
    { words: ["echo", "a $ b"], redirects: [] },
    { words: ["cat", ".env"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("echo x >| f; echo y &> g"), [
    { words: ["echo", "x"], redirects: ["f"] },
    { words: ["echo", "y"], redirects: ["g"] },
  ]);
});

test("&> and &>> are redirects, not command separators", () => {
  assert.deepEqual(splitCommand("echo y &>> g && echo z &>h"), [
    { words: ["echo", "y"], redirects: ["g"] },
    { words: ["echo", "z"], redirects: ["h"] },
  ]);
  assert.deepEqual(splitCommand("a & b"), [
    { words: ["a"], redirects: [] },
    { words: ["b"], redirects: [] },
  ]);
});

test("splitCommand marks pipeline stages; || && ; and newlines start a new pipeline", () => {
  assert.deepEqual(splitCommand("a | b |& c || d && e ; f & g"), [
    { words: ["a"], redirects: [] },
    { words: ["b"], redirects: [], pipedFrom: true },
    { words: ["c"], redirects: [], pipedFrom: true },
    { words: ["d"], redirects: [] },
    { words: ["e"], redirects: [] },
    { words: ["f"], redirects: [] },
    { words: ["g"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("a |\n  b\nc"), [
    { words: ["a"], redirects: [] },
    { words: ["b"], redirects: [], pipedFrom: true },
    { words: ["c"], redirects: [] },
  ]);
});

test("parseCommand links substitution segments to the segment that contains them", () => {
  const { segments } = parseCommand("python3 <(curl x | gunzip) | sh");
  assert.deepEqual(
    segments.map(({ words, pipedFrom, substitutionOf, substitution }) => ({ words, pipedFrom, substitutionOf, substitution })),
    [
      { words: ["python3", "$"], pipedFrom: undefined, substitutionOf: undefined, substitution: undefined },
      { words: ["curl", "x"], pipedFrom: undefined, substitutionOf: 0, substitution: "<(" },
      { words: ["gunzip"], pipedFrom: true, substitutionOf: 0, substitution: "<(" },
      { words: ["sh"], pipedFrom: true, substitutionOf: undefined, substitution: undefined },
    ]
  );
});

test("a here-doc body is data, not commands or quotes", () => {
  assert.deepEqual(splitCommand("cat <<'EOF'\nit's $(rm -rf /)\nEOF\necho done"), [
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand(`git commit -m "$(cat <<'EOF'\nfix: don't break\nEOF\n)" && git push`), [
    { words: ["git", "commit", "-m", "$"], redirects: [] },
    { words: ["cat"], redirects: [] },
    { words: ["git", "push"], redirects: [] },
  ]);
});

test("an unquoted here-doc body still runs its substitutions", () => {
  assert.deepEqual(splitCommand("cat <<EOF > notes.txt\ndon't $(date) `id`\nEOF"), [
    { words: ["cat"], redirects: ["notes.txt"] },
    { words: ["date"], redirects: [] },
    { words: ["id"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("cat <<\"EOF\"\n$(date)\nEOF"), [{ words: ["cat"], redirects: [] }]);
  assert.deepEqual(splitCommand("cat <<E\\OF\n$(date)\nEOF"), [{ words: ["cat"], redirects: [] }]);
});

test("the here-doc body is attached to its command as stdin", () => {
  assert.equal(parseCommand("bash -s <<EOF\nrm -rf /\nEOF").segments[0].stdin, "rm -rf /\n");
  assert.equal(parseCommand("bash <<< 'git push'").segments[0].stdin, "git push");
  assert.deepEqual(parseCommand("bash <<< 'git push'").segments[0].words, ["bash"]);
});

test("<<- strips leading tabs from the delimiter line", () => {
  assert.deepEqual(splitCommand("cat <<-EOF\n\tdon't\n\tEOF\necho done"), [
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("cat <<EOF\n\tEOF\necho hidden"), [{ words: ["cat"], redirects: [] }]);
});

test("two here-docs on one line are read one after the other", () => {
  assert.deepEqual(splitCommand("cat <<A; cat <<'B'\nit's a\nA\nit's b\nB\necho done"), [
    { words: ["cat"], redirects: [] },
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
  assert.equal(parseCommand("diff <<A <<B\na\nA\nb\nB").segments[0].stdin, "b\n");
});

test("an unterminated here-doc consumes the rest of the input", () => {
  assert.deepEqual(splitCommand("cat <<EOF\ngit push origin main"), [{ words: ["cat"], redirects: [] }]);
});

test("a delimiter followed by ')' closes the here-doc inside $( )", () => {
  assert.deepEqual(splitCommand("x=$(cat <<EOF\ndon't\nEOF)\necho done"), [
    { words: ["x=$"], redirects: [] },
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
});

test("<<< is a here-string and << inside arithmetic is a shift, not a here-doc", () => {
  assert.deepEqual(splitCommand("cat <<<EOF\necho done"), [
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("echo $((1<<2))\necho done"), [
    { words: ["echo", "$"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("(( x <<= 1 ))\necho done"), [{ words: ["echo", "done"], redirects: [] }]);
});

test("$'...' and mixed quoting in the delimiter are removed like the shell does", () => {
  assert.deepEqual(splitCommand("cat <<$'EOF'\nit's\nEOF\necho done"), [
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("cat <<E\"O\"F\nit's\nEOF\necho done"), [
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
});

test("maskQuotedText blanks quoted text, comments and here-doc bodies", () => {
  assert.equal(maskQuotedText(`git commit -m "fix it" && echo 'a b'`), `git commit -m "______" && echo '___'`);
  assert.equal(maskQuotedText('echo "a $(cat .env) b"'), 'echo "__$(cat .env)__"');
  assert.equal(maskQuotedText('echo "a \\" b"'), 'echo "______"');
  assert.equal(maskQuotedText("echo hi # x y"), "echo hi _____");
  const body = "prisma migrate deploy\nEOF\n";
  assert.equal(maskQuotedText(`cat <<'EOF'\n${body}npx x`), `cat <<'EOF'\n${"_".repeat(body.length)}npx x`);
  assert.equal(maskQuotedText("cat <<EOF\na $(b) c\nEOF\n"), "cat <<EOF\n__$(b)___" + "____");
});

test("the lexer stays linear on adversarial here-docs", () => {
  const started = Date.now();
  assert.equal(splitCommand("cat <<A\n".repeat(5000)).length, 1);
  assert.ok(splitCommand("cat <<A\n$(cat <<A\n".repeat(3000)).length > 0);
  assert.equal(splitCommand(`cat ${"<<A ".repeat(10000)}\n${"x\n".repeat(10000)}`).length, 1);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

test("$'...' is a quote in which a backslash escapes the next character", () => {
  assert.deepEqual(splitCommand("git commit -m $'fix: don\\'t crash\\n\\nbody' && git push origin main"), [
    { words: ["git", "commit", "-m", "fix: don't crashnnbody"], redirects: [] },
    { words: ["git", "push", "origin", "main"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("echo $'\\''; git push"), [
    { words: ["echo", "'"], redirects: [] },
    { words: ["git", "push"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand(`echo "$'"; git push`), [
    { words: ["echo", "$'"], redirects: [] },
    { words: ["git", "push"], redirects: [] },
  ]);
  assert.equal(maskQuotedText("echo $'it\\'s a; b' x"), "echo $'__________' x");
  assert.deepEqual(splitCommand("cat <<EOF\nit's $'\nEOF\necho done"), [
    { words: ["cat"], redirects: [] },
    { words: ["echo", "done"], redirects: [] },
  ]);
});

test("a comment inside backticks ends at the closing backtick", () => {
  assert.deepEqual(splitCommand("echo `echo hi # x` ; git push origin main"), [
    { words: ["echo", "$"], redirects: [] },
    { words: ["echo", "hi"], redirects: [] },
    { words: ["git", "push", "origin", "main"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("echo `echo hi # a \\` b` ; ls"), [
    { words: ["echo", "$"], redirects: [] },
    { words: ["echo", "hi"], redirects: [] },
    { words: ["ls"], redirects: [] },
  ]);
  assert.deepEqual(splitCommand("echo hi # `x` ; git push"), [{ words: ["echo", "hi"], redirects: [] }]);
});

test("each segment carries its words with quoted characters masked", () => {
  const { segments } = parseCommand(`npm test && git commit -m "terraform apply" 'x*' \\*.md *.pem < in.txt`);
  assert.deepEqual(
    segments.map((segment) => segment.maskedWords),
    [
      ["npm", "test"],
      ["git", "commit", "-m", "_______________", "__", "_.md", "*.pem", "in.txt"],
    ]
  );
});
