import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = resolve(__dirname, '../../data/output/game_data.json');
const dest = resolve(__dirname, '../public/data/game_data.json');

if (!existsSync(src)) {
  if (existsSync(dest)) {
    console.log('[sync-data] Using existing web/public/data/game_data.json');
    process.exit(0);
  }
  console.error(
    '[sync-data] Missing data/output/game_data.json. Run `python -m pipeline.run` from the repo root first.'
  );
  process.exit(1);
}

mkdirSync(dirname(dest), { recursive: true });
copyFileSync(src, dest);
console.log('[sync-data] Synced data/output/game_data.json -> web/public/data/game_data.json');
