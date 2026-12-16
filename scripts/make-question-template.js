// Writes docs/question-template/Satsang-Spark-Question-Template.xlsx: the client's NEW question layout (Dec 2026), with
// the "How to fill", "Questions" (header + EXAMPLE rows) and "Lists" tabs and dropdowns for the single-choice columns.
// The Admin Panel downloads this file (GET /admin/questions/template). Columns and values come from the importer, so
// the template always matches it.
//   npm run make:question-template
const fs = require('fs');
const path = require('path');
const { makeXlsx } = require('../src/utils/xlsxWriter');
const I = require('../src/utils/questionImport');
const { DEFAULT_GROUPS, MAX } = require('../src/utils/questions');

const OUT = path.join(__dirname, '..', 'docs', 'question-template', 'Satsang-Spark-Question-Template.xlsx');
const EXAMPLE = 'EXAMPLE - delete before import';
const STATUSES = ['Draft', 'Ready for review', 'Reviewed - Ready to Import', EXAMPLE];
const TYPES = Object.values(I.TYPE_LABELS);
const header = I.NEW_COLUMNS.map((c) => c.header);
const col = (h) => header.indexOf(h);

/** { header: value } → a row in the template's column order. */
const row = (values) => header.map((h) => values[h] ?? '');
const opts = (pairs) => Object.fromEntries(pairs.flatMap(([en, gu], i) => [[`ENG. OPT. ${i + 1}`, en], [`GUJ. OPT. ${i + 1}`, gu]]));
const base = { STATUS: EXAMPLE, 'WRITTEN BY': 'Example' };

const examples = [
  row({ ...base, 'Q NO.': '1', 'ENG. QUESTION': 'Who founded the Swaminarayan Sampraday?', 'GUJ. QUESTION': 'સ્વામિનારાયણ સંપ્રદાયની સ્થાપના કોણે કરી?',
    ...opts([['Bhagwan Swaminarayan', 'ભગવાન સ્વામિનારાયણ'], ['Gunatitanand Swami', 'ગુણાતીતાનંદ સ્વામી'], ['Gopalanand Swami', 'ગોપાળાનંદ સ્વામી'], ['Muktanand Swami', 'મુક્તાનંદ સ્વામી']]),
    'CORRECT ANSWER': '1', MODE: 'Satsang', 'QUIZ GROUP / TOPIC': 'Sabha 1-10',
    'AGE GROUPS': 'Bals / Balikas A (5-7), Bals / Balikas B (8-9), Bals / Balikas C (10-12), Kishor / Kishori (13-25)',
    DIFFICULTY: 'Easy', 'QUESTION TYPE': 'Multiple Choice', 'USE IN': 'Both' }),
  row({ ...base, 'Q NO.': '2', 'ENG. QUESTION': 'The Bhagavad Gita is a part of the Mahabharata.', 'GUJ. QUESTION': 'ભગવદ્ ગીતા મહાભારતનો એક ભાગ છે.',
    'CORRECT ANSWER': '1', MODE: 'Sanatan', 'QUIZ GROUP / TOPIC': 'Bhagavad Gita',
    'AGE GROUPS': 'Bals / Balikas C (10-12), Kishor / Kishori (13-25), Yuvak / Yuvati A (26-39), Yuvak / Yuvati B (40-55), Vadil (56+)',
    DIFFICULTY: 'Easy', 'QUESTION TYPE': 'True / False', 'USE IN': 'Quizzes', NOTES: 'True / False: the options may stay blank (True / સાચું and False / ખોટું are added).' }),
  row({ ...base, 'Q NO.': '3', 'ENG. QUESTION': 'Which of these are Vedas? (choose all correct answers)', 'GUJ. QUESTION': 'આમાંથી કયા વેદ છે? (બધા સાચા જવાબ પસંદ કરો)',
    ...opts([['Rigveda', 'ઋગ્વેદ'], ['Samaveda', 'સામવેદ'], ['Ramayana', 'રામાયણ'], ['Yajurveda', 'યજુર્વેદ']]),
    'CORRECT ANSWER': '1,2,4', MODE: 'Sanatan', 'QUIZ GROUP / TOPIC': 'Vedas & Upanishads',
    'AGE GROUPS': 'Kishor / Kishori (13-25), Yuvak / Yuvati A (26-39), Yuvak / Yuvati B (40-55), Vadil (56+)',
    DIFFICULTY: 'Medium', 'QUESTION TYPE': 'Multi-Select', 'USE IN': 'Quizzes' }),
  row({ ...base, 'Q NO.': '4', 'ENG. QUESTION': 'Arrange the four Yugas in the correct order.', 'GUJ. QUESTION': 'ચાર યુગને સાચા ક્રમમાં ગોઠવો.',
    ...opts([['Satya Yuga', 'સત્યયુગ'], ['Treta Yuga', 'ત્રેતાયુગ'], ['Dvapara Yuga', 'દ્વાપરયુગ'], ['Kali Yuga', 'કળિયુગ']]),
    'CORRECT ANSWER': 'IN ORDER', MODE: 'Sanatan', 'QUIZ GROUP / TOPIC': 'General Sanatan',
    'AGE GROUPS': 'Kishor / Kishori (13-25), Yuvak / Yuvati A (26-39), Yuvak / Yuvati B (40-55), Vadil (56+)',
    DIFFICULTY: 'Medium', 'QUESTION TYPE': 'Arrange in Order', 'USE IN': 'Both', NOTES: 'Enter the items in the CORRECT order; the app shuffles them for the player.' }),
  row({ ...base, 'Q NO.': '5', 'ENG. QUESTION': 'Diwali is the festival of lights.', 'GUJ. QUESTION': 'દિવાળી પ્રકાશનો તહેવાર છે.',
    'CORRECT ANSWER': '1', MODE: 'Satsang, Sanatan', 'QUIZ GROUP / TOPIC': 'Sabha 1-10, Festivals', 'AGE GROUPS': I.ALL_AGES,
    DIFFICULTY: 'Easy', 'QUESTION TYPE': 'True / False', 'USE IN': 'Both', NOTES: 'One question in BOTH modes: choose both modes and a quiz group of each mode.' }),
];

const howTo = [
  ['Satsang Spark – Question Bank template'],
  ['One row = one question, in English AND Gujarati. Fill the \'Questions\' tab. Delete the EXAMPLE rows before sending. Do not rename, add or reorder columns.'],
  [''],
  ['1. Columns'],
  ['• ENG. QUESTION / GUJ. QUESTION: both required.'],
  ['• ENG. OPT. 1-6 / GUJ. OPT. 1-6: options in pairs. Option 3 in English needs option 3 in Gujarati. No gaps (fill 1, 2, 3 … in order).'],
  [`• Length: a question has at most ${MAX.text} characters and an option at most ${MAX.option}, in English and in Gujarati (spaces count). Longer rows are not imported.`],
  ['• CORRECT ANSWER: Multiple Choice = one option number (2). Multi-Select = numbers with commas (1,3,4). True / False = 1 (True) or 2 (False). Arrange in Order = IN ORDER.'],
  ['• MODE: Satsang, Sanatan, or both (Satsang, Sanatan). One question in both modes is ONE row.'],
  ['• QUIZ GROUP / TOPIC: one or more groups with commas (Sabha 1-10, Festivals). Each must already exist in the Admin Panel and belong to a chosen mode. Needed when USE IN is Quizzes or Both.'],
  [`• AGE GROUPS: one or more with commas, e.g. Bals / Balikas A (5-7), Bals / Balikas B (8-9). "${I.ALL_AGES}" = all ${I.AGE_LABELS.length}.`],
  ['• DIFFICULTY: Easy / Medium / Hard.   • QUESTION TYPE: Multiple Choice / Multi-Select / True / False / Arrange in Order.   • USE IN: Quizzes / Games / Both.'],
  ['• IMAGE FILE NAME, WRITTEN BY, NOTES: optional.   • Q NO. and CHECK: filled by the sheet, ignored by the import.'],
  [''],
  ['2. Question types'],
  ['• Multiple Choice: 2 to 6 options, ONE correct.   • Multi-Select: 2 to 6 options, ONE OR MORE correct.'],
  ['• True / False: leave the options blank (True / સાચું and False / ખોટું are added) or write exactly those 2.'],
  ['• Arrange in Order: 2 to 6 items in the CORRECT order. The app shuffles them for the player.'],
  [''],
  ['3. Status'],
  ['• Draft → Ready for review → Reviewed - Ready to Import. Only "Reviewed - Ready to Import" rows are imported; the others are listed as skipped.'],
  ['• Imported questions arrive as drafts in the Admin Panel. A question already in the bank (same text) is skipped, so the same sheet can be uploaded again.'],
];

const max = Math.max(STATUSES.length, TYPES.length, I.AGE_LABELS.length + 1, DEFAULT_GROUPS.length);
const lists = [['MODE', 'QUESTION TYPE', 'DIFFICULTY', 'USE IN', 'STATUS', 'AGE GROUPS', 'QUIZ GROUP / TOPIC (starting list: groups are managed in the Admin Panel)']];
for (let i = 0; i < max; i++) {
  lists.push([['Satsang', 'Sanatan'][i] || '', TYPES[i] || '', ['Easy', 'Medium', 'Hard'][i] || '', ['Quizzes', 'Games', 'Both'][i] || '',
    STATUSES[i] || '', [I.ALL_AGES, ...I.AGE_LABELS][i] || '', DEFAULT_GROUPS[i]?.[1] || '']);
}

const widths = header.map((h) => (/QUESTION$/.test(h) ? 45 : /OPT/.test(h) ? 22 : h === 'AGE GROUPS' ? 40 : h === 'NOTES' ? 40 : 18));
const file = makeXlsx([
  { name: 'How to fill', rows: howTo, widths: [140], boldHeader: true },
  { name: 'Questions', rows: [header, ...examples], widths, boldHeader: true, freezeHeader: true, validations: [
    { col: col('DIFFICULTY'), list: ['Easy', 'Medium', 'Hard'] }, { col: col('QUESTION TYPE'), list: TYPES },
    { col: col('USE IN'), list: ['Quizzes', 'Games', 'Both'] }, { col: col('STATUS'), list: STATUSES },
  ] },
  { name: 'Lists', rows: lists, widths: [12, 18, 12, 10, 30, 30, 40], boldHeader: true, freezeHeader: true },
]);
fs.writeFileSync(OUT, file);
console.log(`wrote ${path.relative(process.cwd(), OUT)} (${file.length} bytes)`);
