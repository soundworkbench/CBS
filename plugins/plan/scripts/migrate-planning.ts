import { parseArgs } from 'node:util';
import { auditPlanning } from './audit-planning';
import { importCompatibility, loadCompatibilityExporter } from './compatibility';
import { openDatabase } from './postgres';
import { TransferFault, transferPlanning } from './transfer';

async function main() {
  const { values } = parseArgs({ options: {
    'audit-only': { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    'legacy-import': { type: 'boolean' },
    'legacy-checkout': { type: 'string' },
  } });
  if (values['audit-only'] && (values['dry-run'] || values['legacy-import'] || values['legacy-checkout'])) throw new TransferFault('AUDIT_MODE_CONFLICT');
  const sourceUrl = process.env.PLANNING_SOURCE_DATABASE_URL;
  const targetUrl = process.env.PLANNING_TARGET_DATABASE_URL;
  const factsUrl = process.env.PLANNING_SOURCE_FACTS_DATABASE_URL;
  const legacyImportUrl = process.env.PLANNING_LEGACY_IMPORT_DATABASE_URL;
  if (!sourceUrl || !targetUrl || sourceUrl === targetUrl) throw new TransferFault('SOURCE_AND_DESTINATION_REQUIRED');
  if (!values['audit-only'] && legacyImportUrl && [sourceUrl, targetUrl].includes(legacyImportUrl)) throw new TransferFault('LEGACY_IMPORT_SNAPSHOT_INVALID');
  const source = openDatabase(sourceUrl);
  const target = openDatabase(targetUrl);
  const facts = !values['audit-only'] && factsUrl && factsUrl !== sourceUrl ? openDatabase(factsUrl) : undefined;
  const legacyImport = !values['audit-only'] && legacyImportUrl ? openDatabase(legacyImportUrl) : undefined;
  let exporter: Awaited<ReturnType<typeof loadCompatibilityExporter>> | undefined;
  try {
    if (values['audit-only']) {
      const report = await auditPlanning(source.db, target.db);
      console.log(JSON.stringify({ auditOnly: true, ...report }, null, 2));
      return;
    }
    if (values['legacy-checkout']) exporter = await loadCompatibilityExporter(values['legacy-checkout']);
    const active = exporter;
    let snapshot: Awaited<ReturnType<NonNullable<typeof active>['capture']>> | undefined;
    const reconciliation = await transferPlanning(source.db, target.db, {
      dryRun: values['dry-run'] ?? false,
      legacyImport: legacyImport?.db,
      importCatalog: values['legacy-import'],
      beforeTransfer: active && (async (read) => {
        snapshot = facts ? await facts.db.transaction(async (readFacts) => {
          await readFacts('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
          return active.capture(read, readFacts);
        }) : await active.capture(read);
      }),
      afterTransfer: active && (async (_read, write) => {
        if (!values['dry-run'] && snapshot) await importCompatibility(write, snapshot, values['legacy-import']);
      }),
    });
    console.log(JSON.stringify({
      dryRun: values['dry-run'] ?? false,
      compatibility: snapshot ? { units: snapshot.plans.length, marketLevels: snapshot.market.length } : null,
      reconciliation,
    }, null, 2));
  } finally {
    await Promise.allSettled([source.close(), target.close(), facts?.close(), legacyImport?.close(), exporter?.close()]);
  }
}

main().catch((error: unknown) => {
  const stage = error instanceof TransferFault ? error.stage : 'INPUT_OR_EXPORTER';
  console.error(JSON.stringify({ status: 'failed', stage }));
  process.exitCode = 1;
});
