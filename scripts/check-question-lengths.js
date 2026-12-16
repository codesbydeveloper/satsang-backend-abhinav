// Lists the questions whose texts are longer than the limits (question 120, option 75 characters; src/config.js,
// questionLimits). They were saved before the limits (16 Dec 2026): they stay playable, but the next edit or publish
// needs shorter texts. Reads only: nothing is cut or deleted.
//   npm run check:question-lengths
const { pool } = require('../src/db');
const { MAX, longQuestions } = require('../src/utils/questions');

async function main() {
  const list = await longQuestions();
  console.log(`Limits: question ${MAX.text}, option ${MAX.option} characters (English and Gujarati each)`);
  for (const q of list) {
    const start = [...q.text].slice(0, 60).join('');
    console.log(`\n#${q.id}  ${q.status}  ${q.modes.join(', ')}${q.sample ? '  sample' : ''}  "${start}${start === q.text ? '' : '…'}"`);
    for (const p of q.problems) console.log(`   - ${p.message}`);
  }
  console.log(list.length ? `\n${list.length} question(s) to shorten (published: ${list.filter((q) => q.status === 'published').length})` : 'Every question fits.');
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => pool.end());
