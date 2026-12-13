// Terminal prompts for the guided sf init: text input, an arrow-key menu, one key press, colors. Zero dependencies.
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { styleText } from "node:util";

export class Cancelled extends Error {}

// Colors only on a terminal, and never with NO_COLOR set or TERM=dumb (https://no-color.org).
export function createStyle(stream, env = process.env) {
  const enabled = Boolean(stream.isTTY) && !env.NO_COLOR && env.TERM !== "dumb";
  const paint = (format) => (text) => (enabled ? styleText(format, String(text), { validateStream: false }) : String(text));
  return { enabled, bold: paint("bold"), dim: paint("dim"), green: paint("green"), red: paint("red"), cyan: paint("cyan"), yellow: paint("yellow") };
}

const UP = (lines) => `\x1b[${lines}A`;
const CLEAR_DOWN = "\x1b[0J";

export function createPrompter({ input = process.stdin, output = process.stdout, env = process.env } = {}) {
  const style = createStyle(output, env);
  const answered = (message, answer) => output.write(`${style.green("✔")} ${style.bold(message)} ${style.dim("·")} ${answer}\n`);

  function listenForKeys(onKey) {
    emitKeypressEvents(input);
    input.setRawMode?.(true);
    input.resume();
    input.on("keypress", onKey);
    return () => {
      input.off("keypress", onKey);
      input.setRawMode?.(false);
      input.pause();
    };
  }

  async function text(message, { initial = "" } = {}) {
    const lineReader = createInterface({ input, output, terminal: true });
    const abort = new AbortController();
    lineReader.on("SIGINT", () => abort.abort());
    // Input that ends (stdin closed) closes the reader and would leave the question pending forever.
    lineReader.on("close", () => abort.abort());
    const hint = initial ? style.dim(` (${initial})`) : "";
    try {
      const answer = (await lineReader.question(`${style.cyan("?")} ${style.bold(message)}${hint} › `, { signal: abort.signal })).trim() || initial;
      output.write(`${UP(1)}${CLEAR_DOWN}`);
      answered(message, answer || style.dim("none"));
      return answer;
    } catch (error) {
      if (error.name === "AbortError") throw new Cancelled();
      throw error;
    } finally {
      lineReader.close();
    }
  }

  // choices: [{ value, label, hint }]. Resolves the chosen value; esc or ctrl+c rejects with Cancelled.
  function select(message, choices, { initial = 0 } = {}) {
    const width = Math.max(...choices.map(({ label }) => label.length));
    let index = initial;
    // A row that wraps would break the redraw, which moves up one row per choice.
    const hintRoom = (output.columns || 80) - width - 7;
    const fit = (hint) => (hint.length > hintRoom ? `${hint.slice(0, Math.max(hintRoom - 1, 0))}…` : hint);
    const lines = () =>
      choices.map(({ label, hint }, position) => {
        const hintText = hint && hintRoom > 1 ? `  ${style.dim(fit(hint))}` : "";
        return position === index ? `  ${style.cyan("❯")} ${style.cyan(label.padEnd(width))}${hintText}` : `    ${label.padEnd(width)}${hintText}`;
      });
    const draw = () => output.write(`${CLEAR_DOWN}${lines().join("\n")}\n`);
    output.write(`${style.cyan("?")} ${style.bold(message)} ${style.dim("↑↓ enter")}\n`);
    draw();
    return new Promise((resolve, reject) => {
      const stop = listenForKeys((_, key = {}) => {
        const name = key.name;
        if ((key.ctrl && name === "c") || name === "escape") return finish(new Cancelled());
        if (name === "return" || name === "enter") return finish(null);
        if (name === "up" || name === "k") index = (index + choices.length - 1) % choices.length;
        else if (name === "down" || name === "j" || name === "tab") index = (index + 1) % choices.length;
        else return;
        output.write(UP(choices.length));
        draw();
      });
      function finish(error) {
        stop();
        output.write(`${UP(choices.length + 1)}${CLEAR_DOWN}`);
        if (error) {
          output.write(`${style.red("✖")} ${style.bold(message)}\n`);
          reject(error);
        } else {
          answered(message, choices[index].label);
          resolve(choices[index].value);
        }
      }
    });
  }

  // Resolves the name of the next key pressed ("" for ctrl combinations).
  function key() {
    return new Promise((resolve) => {
      const stop = listenForKeys((_, pressed = {}) => {
        stop();
        resolve(pressed.ctrl ? "" : (pressed.name ?? ""));
      });
    });
  }

  // OSC 52: the terminal puts the text on the clipboard of the machine it runs on, also over SSH.
  const copy = (textToCopy) => output.write(`\x1b]52;c;${Buffer.from(textToCopy).toString("base64")}\x07`);

  return { style, text, select, key, copy };
}
