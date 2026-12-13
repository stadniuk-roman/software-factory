// Path conventions shared by check-specs and check-gates. Zero dependencies. Node 18+.

// Test files are recognized by name, for any language: *.test.* / *.spec.*,
// *_test.* / *_spec.*, test_*.py, and anything under a tests/, test/,
// __tests__/, spec/ or e2e/ directory.
export const TEST_FILE = /[._](test|spec)\.[a-z0-9]+$|(^|\/)test_[^/]+\.py$|(^|\/)(tests?|__tests__|spec|e2e)\//i;

export const isTestFile = (relPath) => TEST_FILE.test(relPath);
