// Architecture rules of arch.config.json (`sf check arch`). The config mirrors ARCHITECTURE.md:
//
// {
//   "layers": ["types", "config", "repo", "service", "runtime", "ui"],
//   "domains": [{ "name": "billing", "path": "src/billing" }],
//   "shared": ["src/lib", "src/providers"],
//   "aliases": { "@/": "src/" }
// }
//
// Without "aliases", wildcard entries of compilerOptions.paths in tsconfig.json (or jsconfig.json) are used instead.
//
// Rules enforced (see ARCHITECTURE.md):
//   1. Within a domain, a file in layer N imports only layers 0..N.
//   2. A domain never imports another domain's internals.
//   3. Paths listed in "shared" are importable from anywhere.
// Warns about domain files outside any layer directory (their imports cannot be layer-checked); an index file at the
// domain root is its public entry point and is exempt.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage"]);

export const isDomainList = (domains) =>
  Array.isArray(domains) && domains.every((domain) => typeof domain?.name === "string" && typeof domain?.path === "string");

// Comments and trailing commas are valid in tsconfig.json but not in JSON.
function parseJsonc(text) {
  const withoutComments = text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match, str) => str ?? "");
  return JSON.parse(withoutComments.replace(/,(\s*[}\]])/g, "$1"));
}

// Effective baseUrl and paths of a tsconfig, following relative "extends" (string or array). Package extends
// (e.g. "@tsconfig/next") are skipped: they do not carry project path aliases.
function loadCompilerPaths(root, configPath, seen = new Set()) {
  if (seen.has(configPath)) throw new Error(`circular extends at ${path.relative(root, configPath)}`);
  seen.add(configPath);
  const config = parseJsonc(readFileSync(configPath, "utf8"));
  const configDir = path.dirname(configPath);
  let inherited = { baseUrl: null, paths: null, pathsDir: null };
  const parents = [config.extends ?? []].flat().filter((parent) => parent.startsWith("."));
  for (const parent of parents) {
    let parentPath = path.resolve(configDir, parent);
    if (!existsSync(parentPath) && existsSync(`${parentPath}.json`)) parentPath = `${parentPath}.json`;
    const loaded = loadCompilerPaths(root, parentPath, seen);
    inherited = {
      baseUrl: loaded.baseUrl ?? inherited.baseUrl,
      paths: loaded.paths ?? inherited.paths,
      pathsDir: loaded.paths ? loaded.pathsDir : inherited.pathsDir,
    };
  }
  const options = config.compilerOptions ?? {};
  return {
    baseUrl: options.baseUrl != null ? path.resolve(configDir, options.baseUrl) : inherited.baseUrl,
    paths: options.paths ?? inherited.paths,
    pathsDir: options.paths ? configDir : inherited.pathsDir,
  };
}

// TypeScript resolves "paths" against baseUrl when set, else against the directory of the config that declares them.
export function readTsconfigAliases(root, warn) {
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    const configPath = path.join(root, name);
    if (!existsSync(configPath)) continue;
    let compilerPaths;
    try {
      compilerPaths = loadCompilerPaths(root, configPath);
    } catch (err) {
      warn(`could not read ${name} for path aliases: ${err.message}`);
      return {};
    }
    const base = compilerPaths.baseUrl ?? compilerPaths.pathsDir ?? root;
    const aliases = {};
    for (const [pattern, targets] of Object.entries(compilerPaths.paths ?? {})) {
      if (!pattern.endsWith("*") || !targets?.[0]?.endsWith("*")) continue;
      aliases[pattern.slice(0, -1)] = path.resolve(base, targets[0].slice(0, -1));
    }
    return aliases;
  }
  return {};
}

function walkCode(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walkCode(full));
    else if (CODE_EXTENSIONS.has(path.extname(entry))) files.push(full);
  }
  return files;
}

// Static imports, re-exports, require() and dynamic import() specifiers, each with its offset in the text.
function extractSpecifiers(text) {
  const patterns = [
    /(?:^|\n)\s*(?:import|export)\s[^;'"]*?from\s+['"]([^'"]+)['"]/g,
    /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  return patterns.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => ({
      specifier: match[1],
      offset: match.index + match[0].lastIndexOf(match[1]),
    }))
  );
}

const lineAt = (text, offset) => text.slice(0, offset).split("\n").length;

const isWithin = (absPath, dir) => absPath === dir || absPath.startsWith(dir + path.sep);

export function checkArchitecture(root, config, aliases) {
  const layers = (config.layers ?? []).map((layer) => layer.toLowerCase());
  const domains = config.domains.map((domain) => ({ name: domain.name, path: path.resolve(root, domain.path) }));
  const shared = (config.shared ?? []).map((entry) => path.resolve(root, entry));
  // Longest alias first, so "@/lib/" wins over "@/" regardless of config order.
  const aliasEntries = Object.entries(aliases).sort(([a], [b]) => b.length - a.length);

  const resolveSpecifier = (specifier, fromFile) => {
    for (const [alias, target] of aliasEntries) {
      if (specifier.startsWith(alias)) return path.resolve(root, target, specifier.slice(alias.length));
    }
    if (specifier.startsWith(".")) return path.resolve(path.dirname(fromFile), specifier);
    return null; // bare specifier: an external package, out of scope
  };

  const domainOf = (absPath) =>
    domains.filter((domain) => isWithin(absPath, domain.path)).sort((a, b) => b.path.length - a.path.length)[0] ?? null;

  const layerOf = (absPath, domain) => {
    const firstSegment = path.relative(domain.path, absPath).split(path.sep)[0]?.toLowerCase();
    const index = layers.indexOf(firstSegment);
    return index === -1 ? null : index;
  };

  const errors = [];
  const warnings = [];
  let filesChecked = 0;

  for (const domain of domains) {
    for (const file of walkCode(domain.path)) {
      filesChecked++;
      const relativeFile = path.relative(root, file);
      const sourceLayer = layerOf(file, domain);
      const isDomainEntryPoint = path.dirname(file) === domain.path && /^index\./.test(path.basename(file));
      if (sourceLayer === null && layers.length > 0 && !isDomainEntryPoint) {
        warnings.push(
          `${relativeFile} is not in a layer directory (${layers.join(", ")}), so its imports ` +
            `are not layer-checked. Move it into the layer it belongs to.`
        );
      }
      const text = readFileSync(file, "utf8");
      for (const { specifier, offset } of extractSpecifiers(text)) {
        const resolved = resolveSpecifier(specifier, file);
        if (!resolved || shared.some((entry) => isWithin(resolved, entry))) continue;

        const targetDomain = domainOf(resolved);

        if (targetDomain && targetDomain.name !== domain.name) {
          errors.push(
            `${relativeFile}:${lineAt(text, offset)}: imports "${specifier}" from domain "${targetDomain.name}". ` +
              `Domains do not import each other's internals — go through a shared ` +
              `path (arch.config.json "shared") or a published interface listed in ARCHITECTURE.md.`
          );
          continue;
        }

        if (targetDomain && sourceLayer !== null) {
          const targetLayer = layerOf(resolved, targetDomain);
          if (targetLayer !== null && targetLayer > sourceLayer) {
            errors.push(
              `${relativeFile}:${lineAt(text, offset)}: layer "${layers[sourceLayer]}" imports "${specifier}" from layer ` +
                `"${layers[targetLayer]}". Dependencies flow ${layers.join(" → ")}; ` +
                `move the shared code left, or invert the dependency.`
            );
          }
        }
      }
    }
  }
  return { errors, warnings, filesChecked, domainCount: domains.length };
}
