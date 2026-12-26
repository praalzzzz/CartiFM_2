/** Import the checked-in tracker snapshot into the database. */
import { catalogStats, importSeed } from '../music/catalog.ts';
import { env } from '../env.ts';

const result = importSeed();
console.log(`[seed] ${env.DB_PATH}`);
console.log(`[seed] imported=${result.imported} updated=${result.updated} skipped=${result.skipped}`);
console.log('[seed] catalog:', catalogStats());
