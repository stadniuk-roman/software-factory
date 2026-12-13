// Shell lexer for the guardrail policy (scripts/lib/policy.mjs). Zero
// dependencies. Node 18+. Knows shell syntax, not policy: it splits a command
// line into simple commands and marks which characters are data (quoted text,
// comments, here-doc bodies), so a string argument is never mistaken for a
// command. Not a full shell parser; iterative, so any nesting depth lexes in
// linear time.

const SUBSTITUTION_OPENERS = ["$(", "<(", ">("];
const HERE_DOC_BODY = "here-doc body";
const ANSI_C_QUOTE = "$'";
// Here-docs whose body runs substitutions, nested inside each other's
// substitutions. Deeper bodies are still data but are not scanned, which keeps
// adversarial nesting linear.
const MAX_NESTED_HERE_DOC_BODIES = 16;
const DELIMITER_END = /[\s;&|()<>]/;

// The here-doc operator "<<" or "<<-" at start: { delimiter, quoted,
// stripTabs, end }, end being the index after the delimiter word. Quotes are
// removed as the shell does ('EOF', "EOF", \EOF, E"O"F, $'EOF'); any quoting
// means the body is not expanded. null when no delimiter word follows.
function readHereDocOperator(command, start) {
  let i = start + 2;
  const stripTabs = command[i] === "-";
  if (stripTabs) i++;
  while (command[i] === " " || command[i] === "\t") i++;
  let delimiter = "";
  let quoted = false;
  let quote = null;
  for (; i < command.length; i++) {
    const ch = command[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
      else delimiter += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      quoted = true;
    } else if (ch === "$" && (command[i + 1] === "'" || command[i + 1] === '"')) {
      continue;
    } else if (ch === "\\" && i + 1 < command.length) {
      delimiter += command[++i];
      quoted = true;
    } else if (DELIMITER_END.test(ch)) break;
    else delimiter += ch;
  }
  return delimiter === "" ? null : { delimiter, quoted, stripTabs, end: i };
}

// Where a here-doc body that starts at bodyStart ends: { end, resume }, end
// being the start of the delimiter line and resume the index after it. Inside
// $( ) or backticks the delimiter may be followed directly by the closer
// ("EOF)"); resume then points at the closer. Unterminated: the body runs to
// limit.
function hereDocBounds(command, bodyStart, limit, hereDoc, closer) {
  let lineStart = bodyStart;
  while (lineStart < limit) {
    let lineEnd = command.indexOf("\n", lineStart);
    if (lineEnd === -1 || lineEnd > limit) lineEnd = limit;
    const line = command.slice(lineStart, lineEnd);
    const text = hereDoc.stripTabs ? line.replace(/^\t+/, "") : line;
    if (text === hereDoc.delimiter) return { end: lineStart, resume: Math.min(lineEnd + 1, limit) };
    if (closer !== null && text.startsWith(hereDoc.delimiter + closer)) {
      return { end: lineStart, resume: lineStart + (line.length - text.length) + hereDoc.delimiter.length };
    }
    lineStart = lineEnd + 1;
  }
  return { end: limit, resume: limit };
}

// A comment runs to the end of the line; inside backticks it also ends at the
// next unescaped backtick, which closes the substitution.
function endOfComment(command, start, insideBackticks) {
  const lineEnd = command.indexOf("\n", start);
  const end = lineEnd === -1 ? command.length : lineEnd;
  if (!insideBackticks) return end;
  for (let k = start; k < end; k++) {
    if (command[k] === "\\") k++;
    else if (command[k] === "`") return k;
  }
  return end;
}

// Lexes a command into simple commands and a mask of its data characters.
//
// Each segment is { words, maskedWords, redirects } plus, when they apply
// (maskedWords is words with quoted and escaped characters as "_"):
//   pipedFrom: true       the previous operator was | or |&
//   stdin: "text"         a here-doc body or here-string fed to the command
//   substitutionOf: i     the segment runs inside a substitution of segments[i]
//   substitution: kind    "$(", "<(", ">(", "`" or "$((" (arithmetic)
//
// Handles quotes (also $'...', where a backslash escapes the next
// character), backslash escapes and line continuations, comments (inside
// backticks a comment ends at the closing backtick),
// ; && || | |& & newlines, ( ) groups, > >> >| 2> &> &>> redirects (>&N is a
// file descriptor, not a file), < input redirects (the input file is appended to
// the words, so the program stays first), here-docs (<< and <<-; the body is
// data, and an unquoted body still runs its $( ) and backticks) and
// here-strings (<<<). Command and process substitutions, also inside double
// quotes, leave "$" in the word and become their own segments right after the
// segment that contains them. << inside $(( )) or (( )) is a shift.
export function parseCommand(command) {
  const segments = [];
  const isData = new Uint8Array(command.length);
  const enclosing = [];
  const newLevel = (closer, kind, parentIndex, quoteToResume) => ({
    closer,
    kind,
    parentIndex,
    quoteToResume,
    openGroups: 0,
    arithmeticFloor: null,
    reservedIndex: null,
    words: [],
    maskedWords: [],
    redirects: [],
    inputs: [],
    maskedInputs: [],
    stdin: null,
    pipedFrom: false,
    word: "",
    maskedWord: "",
    inWord: false,
    wordTarget: null,
  });
  let level = newLevel(null, null, null, null);
  let quote = null;
  let pendingHereDocs = [];
  const activeBodies = [];
  let openBackticks = 0;

  // maskedWord shadows word character for character, with quoted and escaped
  // characters replaced by "_".
  const appendToWord = (text, masked = text) => {
    level.word += text;
    level.maskedWord += masked;
    level.inWord = true;
  };
  const appendDataToWord = (text) => appendToWord(text, "_".repeat(text.length));
  const endWord = () => {
    if (!level.inWord) return;
    if (level.wordTarget === "redirect") level.redirects.push(level.word);
    else if (level.wordTarget === "input") {
      level.inputs.push(level.word);
      level.maskedInputs.push(level.maskedWord);
    } else if (level.wordTarget === "here-string") level.stdin = level.word;
    else {
      level.words.push(level.word);
      level.maskedWords.push(level.maskedWord);
    }
    level.word = "";
    level.maskedWord = "";
    level.inWord = false;
    level.wordTarget = null;
  };
  const segmentHasContent = () =>
    level.inWord || level.words.length > 0 || level.redirects.length > 0 || level.inputs.length > 0;
  const reserveSegment = () => {
    if (level.reservedIndex === null) {
      level.reservedIndex = segments.length;
      segments.push(null);
    }
    return level.reservedIndex;
  };
  // Arithmetic text such as "x <<= 1" is not a command, so it is dropped.
  const endSegment = () => {
    endWord();
    level.wordTarget = null;
    const segment = {
      words: [...level.words, ...level.inputs],
      maskedWords: [...level.maskedWords, ...level.maskedInputs],
      redirects: level.redirects,
    };
    if (level.pipedFrom) segment.pipedFrom = true;
    if (level.stdin !== null) segment.stdin = level.stdin;
    if (level.parentIndex !== null) {
      segment.substitutionOf = level.parentIndex;
      segment.substitution = level.kind;
    }
    const hasContent = level.arithmeticFloor === null && (segment.words.length > 0 || segment.redirects.length > 0);
    if (level.reservedIndex !== null) segments[level.reservedIndex] = hasContent ? segment : null;
    else if (hasContent) segments.push(segment);
    level.reservedIndex = null;
    level.words = [];
    level.maskedWords = [];
    level.redirects = [];
    level.inputs = [];
    level.maskedInputs = [];
    level.stdin = null;
    level.pipedFrom = false;
  };
  // The enclosing segment keeps its place before the substitution's segments.
  // A substitution in a here-doc body belongs to the command reading the body.
  const openSubstitution = (closer, kind) => {
    const parentIndex = quote === HERE_DOC_BODY ? activeBodies.at(-1).ownerIndex : reserveSegment();
    if (closer === "`") openBackticks++;
    enclosing.push(level);
    level = newLevel(closer, kind, parentIndex, quote);
    quote = null;
  };
  const closeSubstitution = () => {
    endSegment();
    if (level.closer === "`") openBackticks--;
    quote = level.quoteToResume;
    level = enclosing.pop();
    if (quote !== HERE_DOC_BODY) appendToWord("$");
  };
  // "$(" or "$((" at i; returns the index of its last character.
  const openDollarParen = (i) => {
    if (command[i + 2] !== "(") {
      openSubstitution(")", "$(");
      return i + 1;
    }
    openSubstitution(")", "$((");
    level.openGroups = 1;
    level.arithmeticFloor = 1;
    return i + 2;
  };
  // Reads the bodies of the here-docs started on the line that just ended,
  // from position on. A quoted body is skipped as data; an unquoted one is
  // scanned for substitutions by the main loop, with the remaining here-docs
  // of the line kept until it ends. Returns where the main loop continues.
  const startHereDocs = (position) => {
    for (let k = 0; k < pendingHereDocs.length; k++) {
      const hereDoc = pendingHereDocs[k];
      const limit = activeBodies.at(-1)?.end ?? command.length;
      const { end, resume } = hereDocBounds(command, position, limit, hereDoc, level.closer);
      const owner = segments[hereDoc.ownerIndex];
      if (owner) owner.stdin = command.slice(position, end);
      isData.fill(1, end, resume);
      if (hereDoc.quoted || activeBodies.length >= MAX_NESTED_HERE_DOC_BODIES) {
        isData.fill(1, position, end);
        position = resume;
        continue;
      }
      activeBodies.push({ end, resume, depth: enclosing.length, ownerIndex: hereDoc.ownerIndex, pendingAfter: pendingHereDocs.slice(k + 1) });
      pendingHereDocs = [];
      quote = HERE_DOC_BODY;
      return position;
    }
    pendingHereDocs = [];
    return position;
  };

  for (let i = 0; i < command.length; i++) {
    const activeBody = activeBodies.at(-1);
    if (activeBody && i >= activeBody.end) {
      while (enclosing.length > activeBody.depth) closeSubstitution();
      quote = null;
      activeBodies.pop();
      pendingHereDocs = activeBody.pendingAfter;
      i = startHereDocs(activeBody.resume) - 1;
      continue;
    }
    const ch = command[i];
    const next = command[i + 1];
    if (ch === "\\" && next === "\n") {
      i++;
    } else if (quote === HERE_DOC_BODY) {
      if (ch === "$" && next === "(") i = openDollarParen(i);
      else if (ch === "`") openSubstitution("`", "`");
      else {
        isData[i] = 1;
        if (ch === "\\" && next !== undefined) isData[++i] = 1;
      }
    } else if (quote === "'") {
      if (ch === "'") quote = null;
      else {
        isData[i] = 1;
        appendDataToWord(ch);
      }
    } else if (quote === ANSI_C_QUOTE) {
      if (ch === "'") quote = null;
      else if (ch === "\\" && next !== undefined) {
        isData[i] = 1;
        isData[i + 1] = 1;
        appendDataToWord(command[++i]);
      } else {
        isData[i] = 1;
        appendDataToWord(ch);
      }
    } else if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "$" && next === "(") i = openDollarParen(i);
      else if (ch === "`") openSubstitution("`", "`");
      else if (ch === "\\" && next !== undefined) {
        isData[i] = 1;
        isData[i + 1] = 1;
        appendDataToWord(command[++i]);
      } else {
        isData[i] = 1;
        appendDataToWord(ch);
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      level.inWord = true;
    } else if (ch === "$" && next === "'") {
      quote = ANSI_C_QUOTE;
      level.inWord = true;
      i++;
    } else if (ch === "\\" && next !== undefined) {
      appendDataToWord(command[++i]);
    } else if (ch === "$" && next === "(") {
      i = openDollarParen(i);
    } else if (SUBSTITUTION_OPENERS.includes(ch + next)) {
      i++;
      openSubstitution(")", ch + next);
    } else if (ch === "`") {
      if (level.closer === "`") closeSubstitution();
      else openSubstitution("`", "`");
    } else if (ch === ")" && level.closer === ")" && level.openGroups === 0) {
      closeSubstitution();
    } else if (ch === "#" && !level.inWord) {
      const commentEnd = endOfComment(command, i, openBackticks > 0);
      isData.fill(1, i, commentEnd);
      i = commentEnd - 1;
    } else if (ch === " " || ch === "\t") {
      endWord();
    } else if (ch === "&" && next === ">") {
      endWord();
      i += command[i + 2] === ">" ? 2 : 1;
      level.wordTarget = "redirect";
    } else if ("\n;&|()".includes(ch)) {
      const isPipe = ch === "|" && next !== "|";
      const continuesPipeline = ch === "\n" && level.pipedFrom && !segmentHasContent();
      const opensArithmetic = ch === "(" && next === "(" && !level.inWord;
      if ((ch === "|" && (next === "|" || next === "&")) || (ch === "&" && next === "&") || opensArithmetic) i++;
      if (ch === ")" && level.openGroups > 0) level.openGroups--;
      endSegment();
      level.pipedFrom = isPipe || continuesPipeline;
      if (level.arithmeticFloor !== null && level.openGroups < level.arithmeticFloor) level.arithmeticFloor = null;
      if (ch === "(") level.openGroups += opensArithmetic ? 2 : 1;
      if (opensArithmetic) level.arithmeticFloor ??= level.openGroups;
      if (ch === "\n" && pendingHereDocs.length > 0) i = startHereDocs(i + 1) - 1;
    } else if (ch === ">") {
      if (level.inWord && /^\d$/.test(level.word)) {
        level.word = "";
        level.inWord = false;
      }
      endWord();
      if (next === ">" || next === "|") i++;
      if (command[i + 1] === "&") {
        i++;
        while (/[\d-]/.test(command[i + 1] ?? "")) i++;
      } else {
        level.wordTarget = "redirect";
      }
    } else if (ch === "<" && next === "<" && command[i + 2] === "<") {
      endWord();
      i += 2;
      level.wordTarget = "here-string";
    } else if (ch === "<" && next === "<" && level.arithmeticFloor === null) {
      endWord();
      const hereDoc = readHereDocOperator(command, i);
      if (hereDoc) {
        pendingHereDocs.push({ ...hereDoc, ownerIndex: reserveSegment() });
        i = hereDoc.end - 1;
      } else i++;
    } else if (ch === "<") {
      endWord();
      while (command[i + 1] === "<") i++;
      level.wordTarget = "input";
    } else {
      appendToWord(ch);
    }
  }
  while (enclosing.length > 0) closeSubstitution();
  endSegment();

  const keptIndex = new Map();
  const kept = [];
  segments.forEach((segment, index) => {
    if (!segment) return;
    keptIndex.set(index, kept.length);
    kept.push(segment);
  });
  for (const segment of kept) {
    if (segment.substitutionOf === undefined) continue;
    const parent = keptIndex.get(segment.substitutionOf);
    if (parent === undefined) {
      delete segment.substitutionOf;
      delete segment.substitution;
    } else segment.substitutionOf = parent;
  }
  let masked = "";
  for (let i = 0; i < command.length; i++) masked += isData[i] ? "_" : command[i];
  return { segments: kept, masked };
}

// The simple commands of a shell command as { words, redirects }, plus
// pipedFrom: true for a stage that reads the previous stage's output.
export function splitCommand(command) {
  return parseCommand(command).segments.map(({ words, redirects, pipedFrom }) =>
    pipedFrom ? { words, redirects, pipedFrom } : { words, redirects }
  );
}

// The command with data blanked out ("_"): quoted text, comments, here-doc
// bodies and delimiter lines. Quote characters stay, and so do command
// substitutions inside double quotes or unquoted here-docs, because the shell
// runs them.
export function maskQuotedText(command) {
  return parseCommand(command).masked;
}
