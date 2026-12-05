// Adds 10 sample bilingual questions per mode (Satsang, Sanatan), clearly marked as placeholders ("[Sample]",
// is_sample = 1), published so the app can fetch them. Safe to run again (existing samples are skipped).
//   npm run seed:questions-sample                 add the samples
//   npm run seed:questions-sample -- --remove     delete every sample question
const { pool } = require('../src/db');
const { seedSamples, removeSamples } = require('../src/utils/questionSamples');

async function main() {
  if (process.argv.includes('--remove')) {
    const r = await removeSamples();
    console.log(`Removed ${r.removed} sample question(s).`);
  } else {
    const r = await seedSamples();
    console.log(`Sample questions: ${r.created} added, ${r.skipped} already there.`);
  }
}
main().then(() => pool.end()).catch((e) => { console.error(e); pool.end(); process.exit(1); });
