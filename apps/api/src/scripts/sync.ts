/** Pull the live Google Sheets trackers into the catalog. */
import { runSync, syncStatus } from '../services/tracker.ts';
import { catalogStats } from '../music/catalog.ts';

console.log('[sync] sources:', syncStatus().sources);
const result = await runSync();
for (const source of result.sources) {
  if (source.error) console.error(`[sync] ${source.key}: ERROR ${source.error}`);
  else console.log(`[sync] ${source.key}: rows=${source.rows} records=${source.records} imported=${source.imported} updated=${source.updated}`);
}
console.log('[sync]', result.message);
console.log('[sync] catalog:', catalogStats());
process.exit(result.ok ? 0 : 1);
