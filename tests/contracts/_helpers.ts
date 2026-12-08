import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** Normalises CRLF checkouts to LF so multi-line contract regexes stay platform-independent. */
export function normalise(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** Reads one source file relative to the repository root with LF line endings. */
export function readSource(relPath: string): string {
  return normalise(readFileSync(join(process.cwd(), relPath), "utf8"));
}

/** Recursively collects matching source files in deterministic lexical order. */
export function listSourceFiles(
  relDir: string,
  extensions: readonly string[] = [".ts", ".vue"],
): string[] {
  const root = join(process.cwd(), relDir);
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else if (extensions.some((ext) => entry.endsWith(ext))) {
        out.push(relative(process.cwd(), full).replace(/\\/g, "/"));
      }
    }
  };
  walk(root);
  return out;
}

/**
 * Concatenates every `.ts` / `.vue` file under a directory in deterministic order.
 *
 * Contract tests used to `readFileSync` a single monolithic file (`server.ts`,
 * `index.ts`, `browser.ts`), which accidentally punished extracting submodules.
 * Reading the module tree keeps the exact same contract guarantees across splits.
 */
export function readTreeSources(
  relDir: string,
  extensions: readonly string[] = [".ts", ".vue"],
): string {
  return listSourceFiles(relDir, extensions)
    .map((file) => readSource(file))
    .join("\n");
}

/**
 * Extracts every MCP tool definition block regardless of indentation depth.
 *
 * Works identically whether tools are declared inside `server.ts` (6-space indent)
 * or split across `src/main/mcp/tools/*.ts` (2-space or 4-space indent).
 */
export function extractMcpToolBlocks(source: string): Array<{ indent: string; block: string }> {
  const text = normalise(source);
  const lines = text.split("\n");
  const blocks: Array<{ indent: string; block: string }> = [];

  for (let i = 0; i < lines.length - 1; i += 1) {
    const openMatch = /^([ ]*)\{$/.exec(lines[i]!);
    if (!openMatch) continue;
    const indent = openMatch[1]!;
    const propIndent = `${indent}  `;
    if (!lines[i + 1]!.startsWith(`${propIndent}name: "`)) continue;

    // Walk until the matching closing brace at the same indentation level.
    let end = i + 1;
    while (end < lines.length && lines[end] !== `${indent}},` && lines[end] !== `${indent}}`) {
      end += 1;
    }
    const raw = lines.slice(i + 1, end);
    // Dedent to a canonical 2-space body so callers can parse without caring
    // whether the tool came from `server.ts` or a submodule file.
    const canonical = raw
      .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
      .join("\n");
    blocks.push({ indent, block: canonical });
    i = end;
  }
  return blocks;
}
