#!/usr/bin/env node
/**
 * Generate a declarative migration from src/schema.ts with a required
 * descriptive snake_case name and keep supabase/migrations derived.
 *
 *   npm run db:generate -w @pump/db -- <snake_case_name>
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const name = process.argv[2];
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error('Usage: npm run db:generate -w @pump/db -- <snake_case_name>');
  process.exit(2);
}

const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
run('npx', ['drizzle-kit', 'generate', `--name=${name}`]);
run('node', ['scripts/sync-supabase-migrations.mjs']);
