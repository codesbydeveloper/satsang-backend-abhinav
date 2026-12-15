// Adds 5 sample Word Search puzzles (English + Gujarati), 5 Guess the Difference puzzles and 5 Jigsaws (pictures drawn in
// code, stored in MEDIA_DIR/puzzles), clearly marked as placeholders ("[Sample]", is_sample = 1),
// published so the app can play them. Safe to run again (existing samples are skipped).
//   npm run seed:puzzles-sample                 add the samples
//   npm run seed:puzzles-sample -- --remove     delete every sample puzzle
const { pool } = require('../src/db');
const { seedSamples, removeSamples } = require('../src/utils/puzzleSamples');

async function main() {
  if (process.argv.includes('--remove')) {
    const r = await removeSamples();
    console.log(`Removed ${r.removed} sample puzzle(s).`);
  } else {
    const r = await seedSamples();
    console.log(`Sample puzzles: ${r.created} added, ${r.skipped} already there.`);
  }
}
main().then(() => pool.end()).catch((e) => { console.error(e); pool.end(); process.exit(1); });
