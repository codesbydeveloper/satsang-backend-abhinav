const { query, tx } = require('../db');
const { AGE_GROUP_KEYS } = require('./ageGroup');
const Q = require('./questions');

// 10 sample bilingual questions per mode (chunk 3.1A) so the app and the Admin Panel have something to show before
// Loyadham's question bank arrives. CLEARLY PLACEHOLDER: is_sample = 1 and "[Sample]" / "[નમૂનો]" in front of every
// question. They are published (the app can fetch them) and are removed with `npm run seed:questions-sample -- --remove`.
// Run again: questions already there (same text) are skipped.

const EN = '[Sample] ';
const GU = '[નમૂનો] ';
const TF = [['True', 'સાચું'], ['False', 'ખોટું']];

// [group name, type, difficulty, [en, gu], options [[en, gu], …], correct (option numbers; arrange = written in order)]
const SAMPLES = {
  satsang: [
    ['Sabha 1-10', 'multiple_choice', 'easy', ['Who founded the Swaminarayan Sampraday?', 'સ્વામિનારાયણ સંપ્રદાયની સ્થાપના કોણે કરી?'],
      [['Bhagwan Swaminarayan', 'ભગવાન સ્વામિનારાયણ'], ['Gunatitanand Swami', 'ગુણાતીતાનંદ સ્વામી'], ['Gopalanand Swami', 'ગોપાળાનંદ સ્વામી'], ['Muktanand Swami', 'મુક્તાનંદ સ્વામી']], [1]],
    ['Sabha 1-10', 'true_false', 'easy', ["Bhagwan Swaminarayan's childhood name was Ghanshyam.", 'ભગવાન સ્વામિનારાયણનું બાળપણનું નામ ઘનશ્યામ હતું.'], TF, [1]],
    ['Sabha 1-10', 'multiple_choice', 'easy', ['In which village was Ghanshyam born?', 'ઘનશ્યામનો જન્મ કયા ગામમાં થયો હતો?'],
      [['Chhapaiya', 'છપૈયા'], ['Gadhada', 'ગઢડા'], ['Vadtal', 'વડતાલ'], ['Junagadh', 'જૂનાગઢ']], [1]],
    ['Sabha 1-10', 'multi_select', 'medium', ['Which of these cities have a mandir built by Bhagwan Swaminarayan?', 'આમાંથી કયા શહેરોમાં ભગવાન સ્વામિનારાયણે બંધાવેલું મંદિર છે?'],
      [['Ahmedabad', 'અમદાવાદ'], ['Vadtal', 'વડતાલ'], ['Bhuj', 'ભુજ'], ['Mumbai', 'મુંબઈ']], [1, 2, 3]],
    ['Sabha 1-10', 'arrange_order', 'easy', ['Arrange the morning routine in order.', 'સવારની દિનચર્યાને ક્રમમાં ગોઠવો.'],
      [['Wake up', 'જાગવું'], ['Bath', 'સ્નાન'], ['Puja', 'પૂજા'], ['Breakfast', 'નાસ્તો']], []],
    ['Sabha 11-20', 'true_false', 'easy', ['The Vachanamrut is a scripture of the Swaminarayan Sampraday.', 'વચનામૃત સ્વામિનારાયણ સંપ્રદાયનો ગ્રંથ છે.'], TF, [1]],
    ['Sabha 11-20', 'multiple_choice', 'medium', ["What was the name of Bhagwan Swaminarayan's mother?", 'ભગવાન સ્વામિનારાયણનાં માતાનું નામ શું હતું?'],
      [['Bhaktimata', 'ભક્તિમાતા'], ['Yashoda', 'યશોદા'], ['Kaushalya', 'કૌશલ્યા']], [1]],
    ['Sabha 11-20', 'multiple_choice', 'medium', ["What was the name of Bhagwan Swaminarayan's father?", 'ભગવાન સ્વામિનારાયણના પિતાનું નામ શું હતું?'],
      [['Dharmadev', 'ધર્મદેવ'], ['Vasudev', 'વસુદેવ'], ['Dasharath', 'દશરથ']], [1]],
    ['Sabha 11-20', 'true_false', 'medium', ['Nilkanth Varni travelled across India as a young yogi.', 'નીલકંઠ વર્ણીએ યુવાન યોગી તરીકે આખા ભારતમાં વિચરણ કર્યું.'], TF, [1]],
    ['Sabha 11-20', 'multi_select', 'hard', ['By which of these names was Bhagwan Swaminarayan known?', 'ભગવાન સ્વામિનારાયણ આમાંથી કયા નામે ઓળખાતા હતા?'],
      [['Ghanshyam', 'ઘનશ્યામ'], ['Nilkanth Varni', 'નીલકંઠ વર્ણી'], ['Sahajanand Swami', 'સહજાનંદ સ્વામી'], ['Ravan', 'રાવણ']], [1, 2, 3]],
  ],
  sanatan: [
    ['Bhagavad Gita', 'true_false', 'easy', ['The Bhagavad Gita is a part of the Mahabharata.', 'ભગવદ્ ગીતા મહાભારતનો એક ભાગ છે.'], TF, [1]],
    ['Vedas & Upanishads', 'multi_select', 'medium', ['Which of these are Vedas?', 'આમાંથી કયા વેદ છે?'],
      [['Rigveda', 'ઋગ્વેદ'], ['Samaveda', 'સામવેદ'], ['Ramayana', 'રામાયણ'], ['Yajurveda', 'યજુર્વેદ']], [1, 2, 4]],
    ['General Sanatan', 'arrange_order', 'medium', ['Arrange the four Yugas in the correct order.', 'ચાર યુગને સાચા ક્રમમાં ગોઠવો.'],
      [['Satya Yuga', 'સત્યયુગ'], ['Treta Yuga', 'ત્રેતાયુગ'], ['Dvapara Yuga', 'દ્વાપરયુગ'], ['Kali Yuga', 'કળિયુગ']], []],
    ['Ramayana', 'multiple_choice', 'easy', ['Who wrote the Ramayana?', 'રામાયણ કોણે લખ્યું?'],
      [['Valmiki', 'વાલ્મીકિ'], ['Vyasa', 'વ્યાસ'], ['Kalidas', 'કાલિદાસ']], [1]],
    ['Bhagavad Gita', 'multiple_choice', 'easy', ['Who spoke the Bhagavad Gita to Arjuna?', 'અર્જુનને ભગવદ્ ગીતા કોણે કહી?'],
      [['Shri Krishna', 'શ્રીકૃષ્ણ'], ['Shri Ram', 'શ્રીરામ'], ['Hanumanji', 'હનુમાનજી']], [1]],
    ['Festivals', 'true_false', 'easy', ['Diwali is called the festival of lights.', 'દિવાળીને પ્રકાશનો તહેવાર કહેવામાં આવે છે.'], TF, [1]],
    ['Avatars', 'multiple_choice', 'medium', ['How many avatars of Vishnu are in the Dashavatar?', 'દશાવતારમાં વિષ્ણુના કેટલા અવતાર છે?'],
      [['10', '૧૦'], ['7', '૭'], ['12', '૧૨']], [1]],
    ['General Sanatan', 'multiple_choice', 'easy', ['Which son of Shiv and Parvati has an elephant head?', 'શિવ અને પાર્વતીના કયા પુત્રનું મુખ હાથીનું છે?'],
      [['Ganeshji', 'ગણેશજી'], ['Kartikeya', 'કાર્તિકેય'], ['Hanumanji', 'હનુમાનજી']], [1]],
    ['Mahabharata', 'arrange_order', 'hard', ['Arrange these Pandava brothers from eldest to youngest.', 'આ પાંડવ ભાઈઓને મોટાથી નાના ક્રમમાં ગોઠવો.'],
      [['Yudhishthira', 'યુધિષ્ઠિર'], ['Bhima', 'ભીમ'], ['Arjuna', 'અર્જુન']], []],
    ['Ramayana', 'true_false', 'easy', ['Hanumanji crossed the ocean to reach Lanka.', 'હનુમાનજીએ લંકા પહોંચવા સમુદ્ર ઓળંગ્યો હતો.'], TF, [1]],
  ],
};

/** Adds the samples that are not there yet. Returns { created, skipped }. */
async function seedSamples() {
  let created = 0;
  let skipped = 0;
  for (const [mode, list] of Object.entries(SAMPLES)) {
    for (const [groupName, type, difficulty, [en, gu], options, correct] of list) {
      const textEn = EN + en;
      if ((await query('SELECT 1 FROM questions WHERE mode = ? AND text_en = ? AND is_sample = 1', [mode, textEn])).length) { skipped++; continue; }
      const group = (await query('SELECT id FROM quiz_groups WHERE mode = ? AND name_en = ?', [mode, groupName]))[0];
      const q = Q.fillPositions(Q.normalise({
        mode, quizGroupId: group ? Number(group.id) : null, type, difficulty, useIn: 'both', textEn, textGu: GU + gu,
        ageGroups: AGE_GROUP_KEYS, options: options.map(([oe, og], i) => ({ textEn: oe, textGu: og, isCorrect: correct.includes(i + 1) })),
        writtenBy: 'Sample (placeholder)', notes: 'Placeholder sample question: replace with Loyadham\'s question bank.',
      }));
      Q.assertValid(q, { published: true });
      await tx((c) => Q.insertQuestion(c, q, { status: 'published', sample: true }));
      created++;
    }
  }
  return { created, skipped };
}

/** Deletes every sample question (their options, age groups and stats go with them). */
async function removeSamples() {
  const r = await query('DELETE FROM questions WHERE is_sample = 1');
  return { removed: r.affectedRows };
}

module.exports = { SAMPLES, seedSamples, removeSamples };
