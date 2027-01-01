#!/usr/bin/env node
/**
 * Wipe transactional and operational data for a single station while preserving
 * infrastructure, products, latest fuel prices, customers, suppliers, and
 * financial accounts.
 *
 * Dry-run by default (fails closed). Pass `--apply` (or `DRY_RUN=false`) to execute.
 *
 * Usage:
 *   DIRECT_DATABASE_URL=... npm run db:reset-station -w @pump/db -- \
 *     --station-id <uuid> --confirm-code <station_code> [--apply] [--reset-sequences] [--keep-opening-balances] [--json]
 */
import { appendFileSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { resetStation, schema } from '../dist/index.js';

function readFlagValue(args, flag) {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

/** Fail-closed parser for safety-critical flags that default to true (e.g. DRY_RUN). */
function parseDefaultTrueEnv(value) {
  if (value === undefined) return true;
  return value.trim().toLowerCase() !== 'false';
}

/** Fail-closed parser for opt-in flags that default to false (e.g. RESET_DOCUMENT_SEQUENCES). */
function parseDefaultFalseEnv(value) {
  if (value === undefined) return false;
  return value.trim().toLowerCase() === 'true';
}

const args = process.argv.slice(2);
const jsonOutput = args.includes('--json');

const stationId = readFlagValue(args, '--station-id') ?? process.env.STATION_ID ?? '';
const confirmStationCode =
  readFlagValue(args, '--confirm-code') ?? process.env.CONFIRM_STATION_CODE ?? '';

const applyFlag = args.includes('--apply');
const dryRun = applyFlag ? false : parseDefaultTrueEnv(process.env.DRY_RUN);
const resetDocumentSequences =
  args.includes('--reset-sequences') || parseDefaultFalseEnv(process.env.RESET_DOCUMENT_SEQUENCES);
const resetOpeningBalances = args.includes('--keep-opening-balances')
  ? false
  : parseDefaultTrueEnv(process.env.RESET_OPENING_BALANCES);

const url = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error('Missing DIRECT_DATABASE_URL or DATABASE_URL environment variable.');
  process.exit(2);
}

if (!stationId || !confirmStationCode) {
  console.error(
    'Usage: reset-station.mjs --station-id <uuid> --confirm-code <station_code> [--apply] [--reset-sequences] [--keep-opening-balances] [--json]',
  );
  process.exit(2);
}

function buildMarkdownSummary(result) {
  const modeLabel = result.dryRun ? 'DRY RUN (no changes written)' : 'APPLIED (changes committed)';
  const totalRows = Object.values(result.tableCounts).reduce((sum, n) => sum + n, 0);
  const nonZeroEntries = Object.entries(result.tableCounts).filter(([, count]) => count > 0);

  const lines = [
    `## Station Reset — ${modeLabel}`,
    '',
    `- **Station:** ${result.station.name} (\`${result.station.code}\` / \`${result.station.id}\`)`,
    `- **Organization stations:** ${result.organizationStationCount}${result.isMultiStationOrg ? ' (multi-station org — org-shared resets skipped)' : ''}`,
    `- **Total transactional rows ${result.dryRun ? 'matched' : 'deleted'}:** ${totalRows}`,
    `- **Latest fuel prices kept:** ${result.fuelPricesKept}`,
  ];

  if (result.auditEventId) {
    lines.push(`- **Audit event ID:** \`${result.auditEventId}\``);
  }

  lines.push('', '### Row counts by table', '', '| Table | Rows |', '| --- | ---: |');

  if (nonZeroEntries.length === 0) {
    lines.push('| _(none — already clean)_ | 0 |');
  } else {
    for (const [table, count] of nonZeroEntries) {
      lines.push(`| \`${table}\` | ${count} |`);
    }
  }

  lines.push(
    '',
    '### Column resets on preserved tables',
    '',
    `- \`nozzles.current_reading\`: ${result.resetColumns.nozzles}`,
    `- \`customers.prepaid_balance\`: ${result.resetColumns.customers}`,
    `- \`financial_accounts.opening_balance / opening_date\`: ${result.resetColumns.financialAccounts}`,
    `- \`document_sequences.last_number\`: ${result.resetColumns.documentSequences}`,
  );

  if (result.skippedOrgScoped.length > 0) {
    lines.push('', '### Skipped (multi-station organization)', '');
    for (const item of result.skippedOrgScoped) {
      lines.push(`- \`${item}\``);
    }
  }

  lines.push('');
  return lines.join('\n');
}

const client = postgres(url, { max: 1, onnotice: () => {} });

try {
  const db = drizzle(client, { schema });
  const result = await resetStation(db, {
    stationId,
    confirmStationCode,
    dryRun,
    resetDocumentSequences,
    resetOpeningBalances,
    actorLabel: process.env.GITHUB_ACTOR || process.env.USER || undefined,
  });

  const summaryMd = buildMarkdownSummary(result);

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summaryMd}\n`);
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(summaryMd);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
} finally {
  await client.end();
}
