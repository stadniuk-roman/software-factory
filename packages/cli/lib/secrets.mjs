// Credential patterns shared by scan-secrets and the git
// pre-commit hook. Zero dependencies. Node 18+. One list, so a pattern added
// here protects every path at once.

export const ALLOW_MARKER = "harness:allow-secret";

const SECRET_PATTERNS = [
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { name: "GitHub fine-grained token", re: /\bgithub_pat_[A-Za-z0-9_]{30,}/ },
  { name: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  // Every OpenAI key embeds the base64 of "OpenAI" (T3BlbkFJ), whatever its prefix.
  { name: "OpenAI API key", re: /\bsk-[A-Za-z0-9_-]*T3BlbkFJ[A-Za-z0-9_-]+/ },
  { name: "AWS access key id", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "Slack token", re: /\b(?:xox[abposr]|xapp)-[A-Za-z0-9-]{10,}/ },
  { name: "Stripe live key", re: /\b[rs]k_live_[A-Za-z0-9]{20,}/ },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/ },
  { name: "private key", re: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----/ },
];

// Kinds of secret found in text. Literal values (such as CI secrets passed in
// by the caller) count too when they are long enough not to match by chance.
export function findSecrets(text, literalValues = []) {
  const kinds = SECRET_PATTERNS.filter(({ re }) => re.test(text)).map(({ name }) => name);
  const hasLiteral = literalValues.some((raw) => {
    const value = raw.trim();
    return value.length >= 8 && text.includes(value);
  });
  if (hasLiteral) kinds.push("configured secret value");
  return kinds;
}

// Added lines of a unified diff that look like secrets, as { file, line, kind }
// with the line number in the new file. Lines carrying ALLOW_MARKER are
// skipped (fake values in tests and docs).
export function scanDiff(diff, literalValues = []) {
  const findings = [];
  let file = null;
  let lineNumber = 0;
  let inHeader = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHeader = true;
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      inHeader = false;
      lineNumber = Number(hunk[1]);
      continue;
    }
    if (inHeader) {
      // git appends a tab to header paths that contain spaces
      if (line.startsWith("+++ ")) file = line.slice(4).replace(/\t$/, "").replace(/^b\//, "");
      continue;
    }
    if (line.startsWith("+")) {
      if (!line.includes(ALLOW_MARKER)) {
        for (const kind of findSecrets(line.slice(1), literalValues)) findings.push({ file, line: lineNumber, kind });
      }
      lineNumber++;
    } else if (line.startsWith(" ")) {
      lineNumber++;
    }
  }
  return findings;
}
