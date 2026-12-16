const { query, tx } = require('../db');
const { AGE_GROUP_KEYS } = require('./ageGroup');
const P = require('./puzzles');
const { buildSamples: buildDifferenceSamples } = require('./puzzleDifferenceSamples');
const { buildSamples: buildJigsawSamples } = require('./puzzleJigsawSamples');

// 5 sample Word Search puzzles (English + Gujarati words), 5 sample Guess the Difference puzzles and 5 sample Jigsaws
// (pictures drawn in code: src/utils/puzzleDifferenceSamples.js, puzzleJigsawSamples.js) so the app has something to play before Loyadham's puzzles arrive.
// CLEARLY PLACEHOLDER: is_sample = 1 and "[Sample]" / "[નમૂનો]" in the title. Published, for every age group.

// [title en, title gu, [[word en, word gu, hint en, hint gu], …]]
const SAMPLES = [
  ['Festivals', 'તહેવારો', [
    ['Diwali', 'દિવાળી', 'Festival of lights', 'દીવાનો તહેવાર'], ['Holi', 'હોળી', 'Festival of colours', 'રંગોનો તહેવાર'],
    ['Navratri', 'નવરાત્રી', 'Nine nights of garba', 'ગરબાની નવ રાત'], ['Janmashtami', 'જન્માષ્ટમી', "Krishna's birthday", 'કૃષ્ણનો જન્મદિવસ'],
    ['Uttarayan', 'ઉત્તરાયણ', 'Festival of kites', 'પતંગનો તહેવાર']]],
  ['Ramayana', 'રામાયણ', [
    ['Ram', 'રામ', 'Prince of Ayodhya', 'અયોધ્યાના રાજકુમાર'], ['Sita', 'સીતા', "Ram's wife", 'રામનાં પત્ની'],
    ['Lakshman', 'લક્ષ્મણ', "Ram's brother", 'રામના ભાઈ'], ['Hanuman', 'હનુમાન', 'Crossed the ocean', 'સમુદ્ર ઓળંગ્યો'],
    ['Ayodhya', 'અયોધ્યા', "Ram's city", 'રામની નગરી']]],
  ['Mandir', 'મંદિર', [
    ['Murti', 'મૂર્તિ', null, null], ['Aarti', 'આરતી', 'Sung with lamps', 'દીવા સાથે ગવાય'], ['Prasad', 'પ્રસાદ', 'Blessed food', 'ભગવાનને ધરાવેલું ભોજન'],
    ['Darshan', 'દર્શન', null, null], ['Shikhar', 'શિખર', 'Top of the mandir', 'મંદિરની ટોચ']]],
  ['Mahabharata', 'મહાભારત', [
    ['Krishna', 'કૃષ્ણ', 'Spoke the Gita', 'ગીતા કહી'], ['Arjun', 'અર્જુન', 'Great archer', 'મહાન ધનુર્ધર'], ['Bhima', 'ભીમ', 'Strongest Pandava', 'સૌથી બળવાન પાંડવ'],
    ['Draupadi', 'દ્રૌપદી', null, null], ['Karna', 'કર્ણ', null, null]]],
  ['Satsang', 'સત્સંગ', [
    ['Swaminarayan', 'સ્વામિનારાયણ', null, null], ['Ghanshyam', 'ઘનશ્યામ', 'Childhood name', 'બાળપણનું નામ'], ['Nilkanth', 'નીલકંઠ', 'The young yogi', 'યુવાન યોગી'],
    ['Seva', 'સેવા', 'Selfless service', 'નિઃસ્વાર્થ કામ'], ['Sabha', 'સભા', 'Weekly gathering', 'સાપ્તાહિક મેળાવડો']]],
];

// The difficulty of the 1st to 5th sample of each type (migration 040 gives samples seeded earlier the same mix).
const SAMPLE_DIFFICULTIES = ['easy', 'medium', 'hard', 'medium', 'easy'];

const exists = async (type, titleEn) => (await query('SELECT 1 FROM puzzles WHERE type = ? AND title_en = ? AND is_sample = 1', [type, titleEn])).length > 0;
async function addSample(p) {
  P.assertPublishable(p);
  await tx((c) => P.insertPuzzle(c, p, { status: 'published', sample: true }));
}

/** Adds the samples that are not there yet. Returns { created, skipped } (every type together). */
async function seedSamples() {
  let created = 0;
  let skipped = 0;
  for (const [i, [en, gu, words]] of SAMPLES.entries()) {
    const titleEn = `[Sample] ${en}`;
    if (await exists('word_search', titleEn)) { skipped++; continue; }
    const p = { type: 'word_search', difficulty: SAMPLE_DIFFICULTIES[i], titleEn, titleGu: `[નમૂનો] ${gu}`, ageGroups: AGE_GROUP_KEYS, content: P.parseContent('word_search', {
      wordsEn: words.map(([word, , hint]) => ({ word, hint })), wordsGu: words.map(([, word, , hint]) => ({ word, hint })) }) };
    await addSample(p);
    created++;
  }
  for (const [type, build] of [['guess_difference', buildDifferenceSamples], ['jigsaw', buildJigsawSamples]]) {
    for (const [i, s] of (await build()).entries()) {
      const titleEn = `[Sample] ${s.titleEn}`;
      if (await exists(type, titleEn)) { skipped++; continue; }
      await addSample({ type, difficulty: SAMPLE_DIFFICULTIES[i], titleEn, titleGu: `[નમૂનો] ${s.titleGu}`, ageGroups: AGE_GROUP_KEYS, content: P.parseContent(type, s.content) });
      created++;
    }
  }
  return { created, skipped };
}

/** Deletes every sample puzzle (and the sample pictures no other puzzle uses). */
async function removeSamples() {
  const rows = await query("SELECT content FROM puzzles WHERE is_sample = 1");
  const removed = (await query('DELETE FROM puzzles WHERE is_sample = 1')).affectedRows;
  for (const rel of rows.flatMap((r) => P.imagePaths(P.fromJson(r.content)))) await P.removeImageIfUnused(rel);
  return { removed };
}

module.exports = { SAMPLES, seedSamples, removeSamples };
