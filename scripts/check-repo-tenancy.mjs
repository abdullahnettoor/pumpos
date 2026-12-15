#!/usr/bin/env node
/**
 * Fail the build when a repository under `apps/api/src/infra/repositories/`
 * runs a Drizzle `.from(T)`, `.update(T)`, `.delete(T)`, or
 * `.onConflictDoUpdate(...)` against a tenant table (any table in
 * `packages/db/src/schema.ts` with an `organization_id` column) without an
 * `organizationId` predicate.
 *
 * Background: #716, #718. Supabase RLS is bypassed by the API's privileged DB
 * role, so every repository adapter must scope its own SQL by `organizationId`.
 *
 * A genuine, reviewed exception takes `// tenancy-allow: <reason>` on the
 * query line, the line above it, or the line above the statement start.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.env.REPO_TENANCY_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA_FILE = join(ROOT, 'packages', 'db', 'src', 'schema.ts');
const REPOS_DIR = join(ROOT, 'apps', 'api', 'src', 'infra', 'repositories');
const SOURCE = /\.ts$/;
const TEST = /\.(test|spec)\.ts$/;

/**
 * Strip JS/TS comments while preserving newlines and character offsets so line
 * numbers stay exact and comments never create false matches.
 * @param {string} src
 */
function stripComments(src) {
  let out = '';
  let i = 0;
  let quote = '';
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < src.length) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Extract the slice inside balanced delimiters starting at `openIdx`.
 * @param {string} src
 * @param {number} openIdx
 * @param {string} openChar
 * @param {string} closeChar
 */
function balancedSlice(src, openIdx, openChar = '(', closeChar = ')') {
  let depth = 0;
  let quote = '';
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return { text: src.slice(openIdx, i + 1), end: i + 1 };
    }
  }
  return { text: src.slice(openIdx), end: src.length };
}

/**
 * Discover every Drizzle table exported from `packages/db/src/schema.ts` whose
 * definition declares an `organization_id` column.
 * @param {string} schemaSource
 * @returns {Set<string>}
 */
function loadTenantTables(schemaSource) {
  const clean = stripComments(schemaSource);
  const tables = new Set();
  const re = /export\s+const\s+(\w+)\s*=\s*pgTable\s*\(/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    const tableName = m[1];
    const openParen = clean.indexOf('(', m.index);
    const { text } = balancedSlice(clean, openParen, '(', ')');
    if (/['"]organization_id['"]/.test(text)) {
      tables.add(tableName);
    }
  }
  return tables;
}

/** @param {string} src @param {number} idx */
function lineNumberAt(src, idx) {
  let line = 1;
  for (let i = 0; i < idx; i++) {
    if (src[i] === '\n') line++;
  }
  return line;
}

/**
 * Find the end of the JS/TS statement containing `startIdx` (first `;` at
 * paren/brace/bracket depth 0).
 * @param {string} src
 * @param {number} startIdx
 */
function statementEnd(src, startIdx) {
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let quote = '';
  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '{') brace++;
    else if (ch === '}') {
      if (brace === 0 && paren === 0 && bracket === 0) return i;
      brace = Math.max(0, brace - 1);
    } else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ';' && paren === 0 && brace === 0 && bracket === 0) return i + 1;
  }
  return src.length;
}

/**
 * Find the start of the enclosing statement (searching backward to the previous
 * `;` or `{` at depth 0).
 * @param {string} src
 * @param {number} idx
 */
function statementStart(src, idx) {
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  for (let i = idx - 1; i >= 0; i--) {
    const ch = src[i];
    if (ch === ')') paren++;
    else if (ch === '(') paren = Math.max(0, paren - 1);
    else if (ch === '}') brace++;
    else if (ch === '{') {
      if (brace === 0 && paren === 0 && bracket === 0) return i + 1;
      brace = Math.max(0, brace - 1);
    } else if (ch === ']') bracket++;
    else if (ch === '[') bracket = Math.max(0, bracket - 1);
    else if (ch === ';' && paren === 0 && brace === 0 && bracket === 0) return i + 1;
  }
  return 0;
}

/**
 * Find the start of the enclosing block (`{`) so we can inspect local condition
 * arrays (`const conds = [...]`) built right above the query.
 * @param {string} src
 * @param {number} idx
 */
function enclosingBlockStart(src, idx) {
  let depth = 0;
  for (let i = idx - 1; i >= 0; i--) {
    const ch = src[i];
    if (ch === '}') depth++;
    else if (ch === '{') {
      if (depth === 0) return i;
      depth--;
    }
  }
  return 0;
}

/**
 * Check if `// tenancy-allow:` appears on the match line, the line above it,
 * or the line above the statement start.
 * @param {string[]} rawLines
 * @param {number} matchLine 1-based
 * @param {number} stmtStartLine 1-based
 */
function hasAllowComment(rawLines, matchLine, stmtStartLine) {
  const candidates = new Set([matchLine - 1, matchLine - 2, stmtStartLine - 1, stmtStartLine - 2]);
  for (const idx of candidates) {
    if (idx >= 0 && idx < rawLines.length && /tenancy-allow:/.test(rawLines[idx])) {
      return true;
    }
  }
  return false;
}

/**
 * Extract all `.where(...)` argument slices from a Drizzle statement.
 * @param {string} stmt
 * @returns {string[]}
 */
function extractWhereClauses(stmt) {
  const out = [];
  const re = /\.where\s*\(/g;
  let m;
  while ((m = re.exec(stmt)) !== null) {
    const openParen = stmt.indexOf('(', m.index);
    const { text } = balancedSlice(stmt, openParen, '(', ')');
    out.push(text);
  }
  return out;
}

/**
 * Extract the value expression of a named property (`propName: <expr>`) inside
 * an object literal slice, stopping at the top-level comma or closing brace.
 * @param {string} objSlice
 * @param {string} propName
 * @returns {string | null}
 */
function extractObjectPropertyValue(objSlice, propName) {
  const re = new RegExp(`\\b${propName}\\s*:`);
  const match = re.exec(objSlice);
  if (!match) return null;
  let i = match.index + match[0].length;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let quote = '';
  const start = i;
  for (; i < objSlice.length; i++) {
    const ch = objSlice[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')') {
      if (paren === 0 && brace === 0 && bracket === 0) break;
      paren--;
    } else if (ch === '{') brace++;
    else if (ch === '}') {
      if (brace === 0 && paren === 0 && bracket === 0) break;
      brace--;
    } else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ',' && paren === 0 && brace === 0 && bracket === 0) break;
  }
  return objSlice.slice(start, i);
}

/**
 * Scan one repository file and return any tenancy violations.
 * @param {string} filePath
 * @param {Set<string>} tenantTables
 */
function scanFile(filePath, tenantTables) {
  const raw = readFileSync(filePath, 'utf8');
  const rawLines = raw.split('\n');
  const clean = stripComments(raw);
  const violations = [];
  const rel = relative(ROOT, filePath).split('\\').join('/');

  const opRe = /\.(from|update|delete|insert)\s*\(\s*schema\.(\w+)\s*\)/g;
  let m;
  while ((m = opRe.exec(clean)) !== null) {
    const op = m[1];
    const table = m[2];
    if (!tenantTables.has(table)) continue;

    const matchIdx = m.index;
    const matchLine = lineNumberAt(clean, matchIdx);
    const stmtBegin = statementStart(clean, matchIdx);
    const stmtBeginTrimmed = stmtBegin + (clean.slice(stmtBegin).match(/^\s*/)?.[0].length ?? 0);
    const stmtStartLine = lineNumberAt(clean, stmtBeginTrimmed);
    const stmtEnd = statementEnd(clean, matchIdx);
    const stmt = clean.slice(stmtBegin, stmtEnd);

    if (hasAllowComment(rawLines, matchLine, stmtStartLine)) continue;

    const orgColRe = new RegExp(`schema\\.${table}\\.organizationId\\b`);

    if (op === 'insert') {
      const conflictIdx = stmt.indexOf('.onConflictDoUpdate');
      if (conflictIdx === -1) continue;
      const openParen = stmt.indexOf('(', conflictIdx);
      if (openParen === -1) continue;
      const { text: conflictArgs } = balancedSlice(stmt, openParen, '(', ')');
      const setWhereValue = extractObjectPropertyValue(conflictArgs, 'setWhere');
      const hasSetWhere = setWhereValue !== null && orgColRe.test(setWhereValue);
      if (!hasSetWhere) {
        const conflictLine = lineNumberAt(clean, stmtBegin + conflictIdx);
        if (hasAllowComment(rawLines, conflictLine, stmtStartLine)) continue;
        violations.push({
          file: rel,
          line: conflictLine,
          op: 'onConflictDoUpdate',
          table,
          message: `onConflictDoUpdate on tenant table \`${table}\` is missing \`setWhere\` scoped by \`schema.${table}.organizationId\``,
        });
      }
      continue;
    }

    // `.from(T)` / `.update(T)` / `.delete(T)` must scope by `schema.<T>.organizationId`
    // inside a `.where(...)` predicate (not merely in `.select({...})` projection).
    // Accept the predicate directly inside `.where(...)` OR in a local variable
    // declared in the enclosing block and passed to `.where(...)`.
    const whereSlices = extractWhereClauses(stmt);
    if (whereSlices.some((w) => orgColRe.test(w))) continue;

    const blockStart = enclosingBlockStart(clean, matchIdx);
    const blockPrefix = clean.slice(blockStart, stmtBegin);
    if (whereSlices.length > 0 && orgColRe.test(blockPrefix)) continue;

    violations.push({
      file: rel,
      line: matchLine,
      op,
      table,
      message: `.${op}(schema.${table}) on tenant table \`${table}\` is missing a \`schema.${table}.organizationId\` predicate`,
    });
  }

  return violations;
}

const tenantTables = loadTenantTables(readFileSync(SCHEMA_FILE, 'utf8'));
const files = readdirSync(REPOS_DIR)
  .filter((name) => SOURCE.test(name) && !TEST.test(name))
  .sort()
  .map((name) => join(REPOS_DIR, name));

const violations = files.flatMap((file) => scanFile(file, tenantTables));

if (violations.length > 0) {
  console.error(`\nFound ${violations.length} repository tenancy violation(s):\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  ${v.message}`);
  }
  console.error(
    [
      '',
      'Every Drizzle query/mutation on a tenant table must scope by organizationId',
      '(and setWhere on onConflictDoUpdate). If a query is genuinely exempt, add',
      '`// tenancy-allow: <reason>` with a concrete justification.',
      '',
    ].join('\n'),
  );
  process.exit(1);
}

console.log(
  `Repository tenancy check passed (${files.length} files, ${tenantTables.size} tenant tables).`,
);
