// Placeholder art for Dress Up (Thakorji + Krishna) until Loyadham's final artwork is uploaded in the Admin Panel.
//   npm run seed:dressup-placeholders
// Per idol: a soft silhouette base (when none is uploaded) and 5 labelled items per category (+ 5 flutes for Krishna),
// prices 0, 20, 40, 60, 80, marked as placeholders. Files go to MEDIA_DIR/dressup/. Running it again creates nothing
// twice; items whose image an admin has replaced are never touched. (A placeholder item an admin DELETED is created
// again, so do not re-run it once the real catalogue is in place.)
const config = require('../src/config');
const { pool } = require('../src/db');
const { seedPlaceholders } = require('../src/utils/dressupPlaceholders');

async function main() {
  console.log(`Dress Up placeholders → ${config.mediaDir}`);
  const s = await seedPlaceholders({ log: (m) => console.log(m) });
  console.log(`Done: ${s.created} items created, ${s.redrawn} redrawn, ${s.skipped} already there, ${s.bases} base images.`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
