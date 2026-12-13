import {
  classifySceneVisualMode,
  sanitizeConcreteImageQuery,
} from "../../_shared/visual-media-helpers.js";

const DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const TRAILING_HARAKA_BEFORE_PUNCT_RE = /([^\u0627\u0649\s])[\u064E\u064F\u0650\u064C\u064D]+([،,.:؛!؟]+)$/;
const TRAILING_HARAKA_AT_END_RE = /([^\u0627\u0649\s])[\u064E\u064F\u0650\u064C\u064D]+$/;
const VALID_THEMES = new Set(["power", "mind", "habits"]);
const VALID_TEMPLATES = new Set([
  "hook",
  "comparison",
  "stat_timeline",
  "cutout_story",
  "book_reveal",
  "peak_quote",
  "practical",
  "pause_dossier",
]);

const DEFAULT_HANDLE = "@.athar953";
const STOP_WORDS_AR = new Set([
  "في", "من", "على", "إلى", "الى", "عن", "أن", "ان", "إن", "ما", "لا", "لم", "لن",
  "أو", "او", "ثم", "لكن", "و", "هذا", "هذه", "التي", "الذي", "عندما", "لماذا", "كيف",
]);

function normalizeHandle(raw) {
  const s = String(raw || "").trim();
  if (!s) return DEFAULT_HANDLE;
  return s.startsWith("@") ? s : `@${s}`;
}

function stripDiacritics(text) {
  return String(text || "").replace(DIACRITICS_RE, "");
}

function cleanLabel(text) {
  return stripDiacritics(text).replace(/\s+/g, " ").trim();
}

function normalizeArToken(tok) {
  return stripDiacritics(tok)
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[.,،؛:!؟"'«»()\-—–…]/g, "")
    .trim();
}

function condenseCardLabel(rawVal, displayText, maxWords = 5) {
  const cleanVal = cleanLabel(rawVal);
  if (!cleanVal) return "";
  const tokens = cleanVal.split(/\s+/).filter(Boolean);
  const narrTokens = new Set(String(displayText || "").split(/\s+/).map(normalizeArToken).filter(Boolean));
  if (tokens.length <= maxWords) {
    if (narrTokens.size > 0) {
      const cNorm = tokens.map(normalizeArToken).join(" ");
      const nNorm = String(displayText || "").split(/\s+/).map(normalizeArToken).join(" ");
      if (cNorm && cNorm === nNorm && tokens.length > 3) {
        return tokens.slice(0, 3).join(" ");
      }
    }
    return cleanVal;
  }
  const cNorms = tokens.map(normalizeArToken).filter(Boolean);
  const overlap = cNorms.filter((t) => narrTokens.has(t)).length / Math.max(1, cNorms.length);
  if (overlap >= 0.72) {
    const kw = tokens.filter((w) => !STOP_WORDS_AR.has(normalizeArToken(w)));
    const src = kw.length >= 2 ? kw : tokens;
    return src.slice(0, Math.min(maxWords, 4)).join(" ");
  }
  return tokens.slice(0, maxWords).join(" ");
}

const PAUSE_PUNCT_RE = /[،,.:؛!؟—–…]/;
const ARABIC_CHAR_TEST_RE = /[\u0621-\u064A]/;
const TRAILING_HARAKA_STRIP_RE = /[\u064B-\u0650\u0670]+$/;
const NO_SUKOON_FINAL_RE = /[اأإآىويئؤ]$/;

function enforcePausalSukoon(text) {
  if (!text || !ARABIC_CHAR_TEST_RE.test(text)) return String(text || "");
  const tokens = String(text).trim().split(/\s+/);
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const isLast = i === tokens.length - 1;
    const nextIsPause = i + 1 < tokens.length && [...tokens[i + 1]].every((ch) => PAUSE_PUNCT_RE.test(ch));
    const m = tok.match(/^(.*?)([،,.:؛!؟—–…"'«»()]*)$/);
    if (!m) {
      out.push(tok);
      continue;
    }
    let [, core, punct] = m;
    const atPause = isLast || nextIsPause || PAUSE_PUNCT_RE.test(punct);
    if (core && atPause && ARABIC_CHAR_TEST_RE.test(core)) {
      const hadVowel = TRAILING_HARAKA_STRIP_RE.test(core);
      core = core.replace(TRAILING_HARAKA_STRIP_RE, "");
      if (core && !core.endsWith("\u0652") && !core.endsWith("\u0651") && !NO_SUKOON_FINAL_RE.test(core)) {
        if (hadVowel || /[\u0621-\u064A]$/.test(core)) {
          core = `${core}\u0652`;
        }
      }
    }
    out.push(`${core}${punct}`);
  }
  return out.join(" ");
}

function enforceWordParity(displayText, spokenText) {
  const tashkeelRaw = enforcePausalSukoon(
    String(spokenText || displayText || "")
      .replace(/\.{3,}|…+/g, "…")
      .replace(/\s*[—–]{1,2}\s*/g, " — ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  const tashkeelTokens = tashkeelRaw.split(/\s+/).filter(Boolean);
  const wordTokens = tashkeelTokens.filter((t) => normalizeArToken(t).length > 0);
  const cleanTokens = String(displayText || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => normalizeArToken(t).length > 0);

  const finalClean =
    cleanTokens.length === wordTokens.length && cleanTokens.length > 0
      ? cleanTokens.map((t) => stripDiacritics(t).replace(/[…—–]/g, "")).filter(Boolean)
      : wordTokens.map((t) => stripDiacritics(t).replace(/[…—–]/g, "")).filter(Boolean);

  const cleanStr = finalClean.join(" ");
  const tashkeelStr = tashkeelTokens.join(" ");
  return {
    narration: cleanStr,
    narration_tashkeel: tashkeelStr,
    displayText: cleanStr,
    spokenText: tashkeelStr,
  };
}

function law(id, book_ar, book_en, author_ar, author_en, theme, angle, prompt) {
  return { id, book_ar, book_en, author_ar, author_en, theme, angle, prompt };
}

// Curated 60+ High-Tension Psychology, Power, Negotiation & Habits Knowledge Bank
const KNOWLEDGE_BANK = [
  law("48laws-01-outshine-master", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "لا تتفوق على من فوقك", "القانون الأول من 48 قانوناً للقوة: لماذا يدمر إظهار ذكائك أمام مديرك مستقبلك المهني دون أن يخبرك أحد؟"),
  law("48laws-03-conceal-intentions", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "إخفاء النوايا الحقيقية", "القانون الثالث من 48 قانوناً للقوة: لماذا يفشل الصادق دائماً في كشف نواياه مبكراً وكيف يحمي الغموض خططك؟"),
  law("48laws-04-say-less", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "هيبة قلة الكلام", "القانون الرابع من 48 قانوناً للقوة: كلما تكلمت أكثر لتثبت قيمتك، صغرت صورتك في عيون الحاضرين."),
  law("48laws-05-reputation", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "السمعة خط الدفاع الأول", "القانون الخامس من 48 قانوناً للقوة: كيف تسقط مكانتك في لحظة تردد واحدة دون أي خطأ مادي؟"),
  law("48laws-07-credit", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "حفظ الإنجاز دون احتكاك", "القانون السابع من 48 قانوناً للقوة: لماذا يأخذ غيرك الفضل على تعبك الصامت في الاجتماعات وكيف تغلق الثغرة؟"),
  law("48laws-09-actions-argument", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "الانتصار بالفعل لا بالجدل", "القانون التاسع من 48 قانوناً للقوة: كل جدال كلامي تكسبه يصنع لك عدواً صامتاً ينتظر فرصته."),
  law("48laws-16-absence", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "قيمة الندرة والغياب", "القانون السادس عشر من 48 قانوناً للقوة: متى يجعلك حضورك الدائم رخيصاً ويمحو هيبتك مقابل انسحاب محسوب؟"),
  law("48laws-18-isolation", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "خطر الانعزال المفرط", "القانون الثامن عشر من 48 قانوناً للقوة: لماذا يحولك بناء قلعة عاجية حول نفسك إلى هدف أعمى لأبسط المؤامرات؟"),
  law("48laws-19-opponent", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "قراءة نوع الخصم", "القانون التاسع عشر من 48 قانوناً للقوة: كيف تكتشف الشخص الذي ينتقم بصمت لسنوات بسبب إهانة عابرة؟"),
  law("48laws-20-no-commit", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "استقلالية القرار بين الأطراف", "القانون العشرون من 48 قانوناً للقوة: لماذا يخسر من ينحاز بسرعة في صراعات الآخرين ولا يملك أحد زمام استقلاله؟"),
  law("48laws-21-sucker", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "إخفاء دهائك مؤقتاً", "القانون الحادي والعشرون من 48 قانوناً للقوة: لماذا يستدرج التظاهر ببراءة السؤال خصمك لكشف أوراقه كاملة؟"),
  law("48laws-28-boldness", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "تكلفة التردد القاتلة", "القانون الثامن والعشرون من 48 قانوناً للقوة: التردد في اللحظة الحاسمة يضاعف المخاطر بينما يربك الحسم خصومك."),
  law("48laws-33-thumbscrew", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "اكتشاف نقطة الضعف العاطفية", "القانون الثالث والثلاثون من 48 قانوناً للقوة: ما الجوع الخفي في طفولة كل إنسان والذي يفتح لك مفاتيح قراره؟"),
  law("48laws-38-conform", "48 قانوناً للقوة", "The 48 Laws of Power", "روبرت غرين", "Robert Greene", "power", "حرية التفكير تحت قناع الانسجام", "القانون الثامن والثلاثون من 48 قانوناً للقوة: متى تساير القطيع في القشور لتحمي أفكارك الجريئة من الرفض؟"),
  law("human-01-irrationality", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "وهم العقلانية في القرارات", "قانون اللاعقلانية من كتاب قوانين الطبيعة البشرية: كيف تتحكم مشاعرنا القديمة في قرارات نظنها منطقية تماماً؟"),
  law("human-02-narcissism", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "فخ النرجسية المبطنة", "قانون النرجسية من كتاب قوانين الطبيعة البشرية: ثلاث علامات صامتة تكشف الشخص النرجسي في أول لقاء عمل."),
  law("human-03-roleplay", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "كشف الأقنعة من الإشارات الصامتة", "قانون التظاهر من كتاب قوانين الطبيعة البشرية: لماذا تكشف النبرة ونظرة العين الخاطفة ما يخفيه اللسان المنمق؟"),
  law("human-06-myopia", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "قصر النظر الزمني", "قانون قصر النظر من كتاب قوانين الطبيعة البشرية: لماذا ينفجر الإنسان أمام مشكلة اليوم وينسى اللعبة الطويلة؟"),
  law("human-07-defensive", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "power", "إذابة الجدار الدفاعي", "قانون الدفاعية من كتاب قوانين الطبيعة البشرية: كلما حاولت إقناع أحد بخطئه زاد عناده، إلا بهذه الحيلة."),
  law("human-09-shadow", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "mind", "الجانب المظلم المكبوت", "قانون الكبت من كتاب قوانين الطبيعة البشرية: لماذا يتسرب عدوانك المكبوت في نكات بريئة تفضح حقيقتك للآخرين؟"),
  law("human-10-envy", "قوانين الطبيعة البشرية", "The Laws of Human Nature", "روبرت غرين", "Robert Greene", "power", "الحسد المقنّع بالمحبة", "قانون الحسد من كتاب قوانين الطبيعة البشرية: أخطر حسد هو الذي يأتي على لسان صديق يشكر نجاحك بابتسامة متوترة."),
  law("voss-01-mirroring", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "قوة تكرار الكلمات الثلاث", "تقنية المرآة من كتاب لا تقسم الفرق أبداً: ثلاث كلمات تكررها بصوت هادئ تجعل خصمك يكشف كل ما يخفيه."),
  law("voss-02-empathy", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "mind", "تسمية خوف الخصم علناً", "التعاطف التكتيكي عند كريس فوس: عندما تصف قلق الشخص المقابل بكلماتك قبل أن يتكلم، يسقط دفاعه فوراً."),
  law("voss-03-power-no", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "لماذا تحرر كلمة لا المحاور", "مفارقة كلمة لا في التفاوض: لماذا يرتعب المحاور من قول نعم بينما تمنحه لا إحساساً بالسيطرة يجعله يلين؟"),
  law("voss-04-thats-right", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "mind", "الفرق بين محق وأنت على حق", "خدعة المفاوض الخبير: إذا قال لك خصمك أنت محق فهو يريد التخلص منك، متى يتحقق الاختراق الحقيقي؟"),
  law("voss-05-how", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "إعادة القوة بسؤال كيف", "السؤال المعاير عند كريس فوس: جملة واحدة تبدأ بكيف أفعل ذلك تجعل خصمك يحل مشكلتك بدلاً من مهاجمتك."),
  law("voss-06-audit", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "تسمية الاتهام قبل خصمك", "جرد الاتهامات في المفاوضات الصعبة: لماذا تبطل مفعول أخطر انتقادات خصمك حين تنطقها أنت أولاً؟"),
  law("voss-07-dj-voice", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "mind", "إيقاع الصوت الهابط للسلطة", "نبرة مذيع آخر الليل عند كريس فوس: كيف يغير خفض النبرة في نهاية الجملة استجابة الدماغ خلال ثانية؟"),
  law("prince-01-feared-loved", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "المهابة مقابل المحبة المصلحية", "معضلة مكيافيلي الخالدة: لماذا يسهل كسر علاقة قائمة على الود مقارنة باحترام يخشى عواقب تجاوز الحدود؟"),
  law("prince-02-avoid-hatred", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "فرق المهابة عن الكراهية", "الخط الفاصل عند مكيافيلي: متى يتحول الحزم من هيبة تحمي قيادتك إلى احتقار يجمع الخصوم ضدك؟"),
  law("prince-03-flatterers", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "سم المديح المبالغ فيه", "تحذير مكيافيلي من المتملقين: كيف تفرق بين نصيحة مخلصة وإطراء يعميك عن الفخ حتى فوات الأوان؟"),
  law("prince-04-fox-lion", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "ازدواجية الأسد والثعلب", "قاعدة الأسد والثعلب في كتاب الأمير: لماذا لا تكفي القوة لكشف الفخاخ ولا يكفي الدهاء لهزيمة الذئاب؟"),
  law("prince-05-half-measures", "الأمير", "The Prince", "نيكولو مكيافيلي", "Niccolo Machiavelli", "power", "كلفة الحلول الوسط", "خطأ أنصاف الحلول عند مكيافيلي: لماذا يرتد العقاب الخفيف أو التساهل المؤقت بانتقام مضاعف لاحقاً؟"),
  law("atomic-01-environment", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "وهم ضعف الإرادة والبيئة", "فخ الإرادة في العادات الذرية: لماذا تفشل قوة العزيمة أمام غرفة مصممة لاستهلاك انتباهك دون وعي؟"),
  law("atomic-02-two-min", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "كسر مقاومة البداية", "قاعدة الدقيقتين من كتاب العادات الذرية: كيف تتحايل على مقاومة دماغك لأصعب مهمة دون حماس كاذب؟"),
  law("atomic-03-identity", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "الهوية تسبق النتيجة", "سر التغيير العميق عند جيمس كلير: كل قرار يومي ليس خطوة نحو هدف، بل صوت انتخابي لشخصيتك القادمة."),
  law("atomic-04-plateau", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "وادي الإحباط المخفي", "وادي الإحباط في العادات الذرية: لماذا يتوقف 90% من الناس قبل اللحظة التي يتفجر فيها التراكم؟"),
  law("atomic-05-never-twice", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "قانون ألا تخطئ مرتين", "القاعدة الذهبية عند السقوط في العادات الذرية: ليست الزلة الأولى هي التي تدمرك، بل الاستسلام في اليوم الثاني."),
  law("atomic-06-friction", "العادات الذرية", "Atomic Habits", "جيمس كلير", "James Clear", "habits", "هندسة الاحتكاك السلوكي", "قانون الاحتكاك عند جيمس كلير: عشرون ثانية إضافية بينك وبين هاتفك تكفي لكسر عادة تسرق ثلاث ساعات يومياً."),
  law("kahneman-01-sys1", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "فخ النظام الأول السريع", "فخ الدماغ الكسول عند كانيمان: كيف يصدر عقلك حكماً نهائياً خاطئاً في نصف ثانية ويدافع عنه بمنطق لاحق؟"),
  law("kahneman-02-anchoring", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "سحر رقم الإرساء الأول", "تأثير الإرساء من كتاب التفكير السريع والبطيء: أول رقم يُطرح في أي صفقة يأسر عقلك دون أن تلاحظ."),
  law("kahneman-03-loss", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "ألم الخسارة يضاعف متعة الربح", "سر الخسارة عند كانيمان: ألم فقدان مئة دولار يضرب أعصابك بقوة مضاعفة عن فرحة ربح المبلغ نفسه."),
  law("kahneman-04-halo", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "عمى هالة الانطباع الأول", "تأثير الهالة في علم النفس: كيف تخدع الثقة الظاهرية عقلك فتصدق كفاءة شخص لم يثبت جدارته بعد؟"),
  law("kahneman-05-peak-end", "التفكير السريع والبطيء", "Thinking, Fast and Slow", "دانيال كانيمان", "Daniel Kahneman", "mind", "تزوير الذاكرة عبر الذروة والنهاية", "قاعدة الذروة والنهاية عند كانيمان: الذاكرة لا تحفظ طول التجربة بل أقوى لحظة فيها وطريقة انتهائها فقط."),
  law("cialdini-01-reciprocity", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "قيد الدين غير المرئي", "فخ المعاملة بالمثل عند تشالديني: هدية بسيطة مجانية قد تجعل الإنسان يقدم تنازلاً يفوق قيمتها بعشرة أضعاف."),
  law("cialdini-02-commitment", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "تدرج الالتزام الصامت", "تقنية القدم في الباب عند تشالديني: الموافقة على طلب صغير تغير صورتك الذاتية لتقول نعم لأصعب الطلبات."),
  law("cialdini-03-socialproof", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "mind", "غريزة الدليل الاجتماعي", "خديعة الدليل الاجتماعي عند تشالديني: كلما زاد غموض الموقف قلّد الإنسان الحشد حتى لو كان يسير نحو الخطر."),
  law("cialdini-04-authority", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "رموز السلطة والطاعة العمياء", "تأثير رموز السلطة عند تشالديني: بدلة رسمية ولقب أو نبرة حاسمة تعطل التفكير النقدي لدى معظم الناس."),
  law("cialdini-05-scarcity", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "هوس الندرة والفرص المغلقة", "مبدأ الندرة عند تشالديني: لماذا تشتد رغبة الإنسان فجأة فيما كاد يرفضه لمجرد أن الباب يوشك أن يغلق؟"),
  law("suntzu-01-subdue", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "الانتصار قبل المواجهة", "أعلى مهارة في فن الحرب لسون تزو: هزيمة خطة خصمك بصمت قبل أن تبدأ أي مواجهة مكلفة."),
  law("suntzu-02-deception", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "التضليل الهادئ حول القدرات", "قاعدة القوة والضعف عند سون تزو: عندما تكون مستعداً أظهر الهدوء العادي، وعندما تبعد أوهم خصمك بالقرب."),
  law("suntzu-03-anger", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "استفزاز خصم متوتر", "خدعة استفزاز الغاضب في فن الحرب: من السهل هزيمة خصم يتخذ قراره تحت ضغط الاستفزاز لا الحساب."),
  law("suntzu-04-terrain", "فن الحرب", "The Art of War", "سون تزو", "Sun Tzu", "power", "اختيار ساحة النقاش", "قاعدة أرض المعركة عند سون تزو: لا تخض نقاشاً أو تفاوضاً في ملعب حدد خصمك قواعده وتوقيته مسبقاً."),
  law("marcus-01-control", "التأملات", "Meditations", "ماركوس أوريليوس", "Marcus Aurelius", "mind", "فصل السيطرة الداخلية", "مبدأ السيطرة في تأملات ماركوس أوريليوس: لماذا ينهار الإنسان حين يحاول حكم ردود أفعال الناس ويهمل عقله؟"),
  law("marcus-02-obstacle", "التأملات", "Meditations", "ماركوس أوريليوس", "Marcus Aurelius", "habits", "تحويل العقبة إلى مسار", "فلسفة ماركوس أوريليوس في الأزمات: العائق الذي يغلق طريقك اليوم هو نفسه المادة التي تصنع قوتك الجديدة."),
  law("marcus-03-opinion", "التأملات", "Meditations", "ماركوس أوريليوس", "Marcus Aurelius", "mind", "الحكم المضاف يصنع الألم", "سر الهدوء الرواقي عند ماركوس أوريليوس: الحدث لا يؤذيك؛ القصة المبالغ فيها التي تضيفها فوق الحدث هي السم."),
  law("berne-01-ego", "ألعاب يلعبها الناس", "Games People Play", "إريك بيرن", "Eric Berne", "mind", "فخ حوار الأب والطفل", "تحليل المعاملات لإريك بيرن: كيف تجرك نبرة لوم واحدة للرد بعقلية طفل غاضب رغم سنك ومنصبك؟"),
  law("berne-02-triangle", "ألعاب يلعبها الناس", "Games People Play", "إريك بيرن", "Eric Berne", "mind", "مثلث الضحية والمنقذ", "مثلث الدراما من كتاب ألعاب يلعبها الناس: لماذا ينقلب الشخص الذي تتطوع لإنقاذه دائماً إلى لومك لاحقاً؟"),
  law("berne-03-kick-me", "ألعاب يلعبها الناس", "Games People Play", "إريك بيرن", "Eric Berne", "mind", "لعبة استدراج الرفض", "لعبة ارفضني في علم النفس السلوكي: أشخاص يستفزون كل علاقة جديدة حتى يفشل الطرف الآخر فيتحقق ظنهم القديم."),
  law("franklin-01-favor", "علم النفس المظلم والإقناع", "Dark Psychology & Persuasion", "بنجامين فرانكلين", "Benjamin Franklin", "power", "تأثير طلب المعروف الصغير", "تأثير بنجامين فرانكلين النفسي: أسرع طريقة لكسب احترام شخص يكرهك هي أن تطلب منه خدمة صغيرة لا أن تخدمه."),
  law("dark-01-spotlight", "علم النفس المظلم والإقناع", "Dark Psychology & Persuasion", "علم النفس المعرفي", "Cognitive Psychology", "mind", "وهم بقعة الضوء", "وهم بقعة الضوء النفسي: أنت تظن الجميع يراقب خطأك، بينما في الحقيقة كل شخص منشغل بمظهره هو."),
  law("dark-02-door-face", "التأثير: علم نفس الإقناع", "Influence: The Psychology of Persuasion", "روبرت تشالديني", "Robert Cialdini", "power", "الباب في الوجه ثم التراجع", "تكتيك الباب في الوجه: ابدأ بطلب كبير يرفضه الطرف الآخر ليشعر بالذنب فيوافق فوراً على هدفك الحقيقي."),
  law("dark-03-silence", "لا تقسم الفرق أبداً", "Never Split the Difference", "كريس فوس", "Chris Voss", "power", "فخ الثواني الثلاث الصامتة", "قاعدة الثواني الثلاث من صمت المفاوض: صمتك الهادئ بعد سؤال حرج يدفع الكاذب لإضافة تبرير يفضح قصته."),
  law("war33-01-strategy", "33 استراتيجية للحرب", "The 33 Strategies of War", "روبرت غرين", "Robert Greene", "power", "الهدف البعيد وسط الفوضى", "الاستراتيجية الكبرى عند روبرت غرين: لماذا يربح المعارك الصغيرة من يملك أعصاباً باردة ويرفض الاستفزاز الفوري؟"),
  law("money-01-wealth", "سيكولوجية المال", "The Psychology of Money", "مورغان هاوسل", "Morgan Housel", "habits", "الغرور مقابل الحرية", "أعمق مفارقة في سيكولوجية المال: ما تراه من سيارات فاخرة ليس الثروة بل المبلغ الذي خسره أصحابها لشراء نظرة الناس."),
];

function planNextEpisode({ playbook, episodes, coveredTitles, studioSettings }) {
  const recent = Array.isArray(episodes) ? episodes : [];
  const channelHandle = normalizeHandle(studioSettings?.channel_handle);

  const promotedSources = new Set(
    recent
      .filter((e) => e.platform === "youtube")
      .map((e) => String(e.source_episode_id || e.script_json?.source_episode_id || "").trim())
      .filter(Boolean),
  );
  const latestPlatform = String(recent[0]?.platform || "").toLowerCase();

  if (latestPlatform !== "youtube") {
    const winShort = recent.find((e) => {
      if (e.platform !== "tiktok" || e.status !== "completed" || !e.id) return false;
      if (promotedSources.has(String(e.id))) return false;
      const tier = String(e.performance_tier || "").toUpperCase();
      const score = Number(e.composite_score || 0);
      return tier === "S" || score >= 78;
    });

    if (winShort) {
      const sjW = winShort.script_json || {};
      const promoTheme = VALID_THEMES.has(String(winShort.theme || sjW.theme || ""))
        ? String(winShort.theme || sjW.theme)
        : "power";
      const promoTitle = cleanLabel(winShort.title || winShort.user_prompt || "حلقة فائزة");
      const bookAr = cleanLabel(sjW.book_title_ar || "");
      return {
        platform: "youtube",
        production_mode: "youtube_long",
        target_duration_sec: 300,
        seamless_loop: false,
        tone_intensity: "balanced",
        theme: promoTheme,
        source_episode_id: winShort.id,
        book_title_ar: bookAr,
        book_title_en: String(sjW.book_title_en || ""),
        author_ar: cleanLabel(sjW.author_ar || ""),
        author_en: String(sjW.author_en || ""),
        prompt: `ترقية وتوسيع هذا الشورت الفائز إلى حلقة يوتيوب وثائقية عميقة (5 دقائق): ${promoTitle}${bookAr ? ` — من كتاب ${bookAr}` : ""}`,
        strategy_reason_ar: "ترقية تلقائية لفيديو قصير فائز (فئة S / أداء مرتفع) إلى حلقة يوتيوب موسعة (5 دقائق).",
        channel_handle: channelHandle,
      };
    }
  }

  const production_mode = "standard_30s";
  const target_duration_sec = 30;

  const historyText = [
    ...(Array.isArray(coveredTitles) ? coveredTitles : []),
    ...recent.slice(0, 30).map((e) => `${e.title || ""} ${e.user_prompt || ""} ${e.script_json?.book_title_ar || ""}`),
  ]
    .join("\n")
    .toLowerCase();

  const latestTwoText = recent
    .slice(0, 2)
    .map((e) => `${e.title || ""} ${e.user_prompt || ""} ${e.script_json?.book_title_ar || ""}`)
    .join(" ")
    .toLowerCase();

  const pbText = [
    ...(Array.isArray(playbook?.winning_angles) ? playbook.winning_angles : []),
    ...(Array.isArray(playbook?.winning_hooks) ? playbook.winning_hooks : []),
  ]
    .join(" ")
    .toLowerCase();

  let bestLaw = KNOWLEDGE_BANK[0];
  let bestScore = -999;

  KNOWLEDGE_BANK.forEach((item, idx) => {
    const angleTokens = item.angle.split(/\s+/).filter((w) => w.length >= 3);
    const hits = angleTokens.filter((t) => historyText.includes(t.toLowerCase())).length;
    const alreadyCovered = hits >= Math.max(2, angleTokens.length - 1);
    let score = alreadyCovered ? -100 : 50;
    if (latestTwoText.includes(item.book_ar.toLowerCase()) || latestTwoText.includes(item.book_en.toLowerCase())) {
      score -= 18;
    }
    if (pbText) {
      score += angleTokens.filter((t) => pbText.includes(t.toLowerCase())).length * 8;
    }
    score -= idx * 0.01;
    if (score > bestScore) {
      bestScore = score;
      bestLaw = item;
    }
  });

  return {
    platform: "tiktok",
    production_mode,
    target_duration_sec,
    seamless_loop: true,
    tone_intensity: "sharp",
    theme: VALID_THEMES.has(bestLaw.theme) ? bestLaw.theme : "power",
    source_episode_id: "",
    book_title_ar: bestLaw.book_ar,
    book_title_en: bestLaw.book_en,
    author_ar: bestLaw.author_ar,
    author_en: bestLaw.author_en,
    law_id: bestLaw.id,
    prompt: bestLaw.prompt,
    strategy_reason_ar:
      "اختيار قانون نفسي جديد بإيقاع 28–35 ثانية (7–9 مشاهد) وحلقة لانهائية لتعظيم الإكمال.",
    channel_handle: channelHandle,
  };
}

async function callGeminiJson(geminiKey, promptText, temperature = 0.6) {
  const models = ["gemini-2.5-flash", "gemini-flash-latest"];
  let lastError = "";
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig: { temperature, responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) {
        lastError = `${model} HTTP ${res.status}`;
        continue;
      }
      const data = await res.json();
      const parts = (data.candidates?.[0]?.content?.parts || []).filter((p) => p && !p.thought && p.text);
      const rawText = parts.map((p) => p.text).join("\n").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
      return JSON.parse(rawText);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError || "Gemini API error");
}

function buildFallbackJury(raw, scenes) {
  const title = cleanLabel(raw.title || "حلقة أثر");
  const coverA = cleanLabel(raw.cover_a_headline || raw.cover_headline || title);
  const coverB = cleanLabel(raw.cover_b_headline || raw.subtitle || coverA);
  const triggers = ["تخسر", "خسارة", "فخ", "تهديد", "خطأ", "سر", "صمت", "عدو"];
  const aScore = triggers.filter((w) => coverA.includes(w)).length;
  const bScore = triggers.filter((w) => coverB.includes(w)).length;
  const winVar = bScore > aScore ? "B" : "A";
  const winHl = (winVar === "B" ? coverB : coverA).split(/\s+/).slice(0, 5).join(" ");
  return {
    winning_title: title,
    winning_cover_variant: winVar,
    winning_cover_headline: winHl,
    winning_hook_headline: condenseCardLabel(scenes[0]?.hookHeadline || coverA, scenes[0]?.displayText || "", 5),
    winning_hook_reason: "اختارت لجنة المحللين النسخة الأعلى في إثارة الفضول النفسي وتجنب الخسارة.",
    confidence_score: 88,
    scene_query_upgrades: [],
    panel_notes_ar: {
      algorithm_analyst: "الخطاف الافتتاحي يحقق سرعة صدمة بصرية خلال أول ثانيتين.",
      behavior_analyst: "الزاوية توظف تجنب الخسارة وتفتح مساحة نقاش جدلي.",
      visual_director: `اعتماد الغلاف ${winVar} مع استعلامات بصرية واقعية.`,
    },
  };
}

export async function onRequest(context) {
  try {
    return await handleProduceRequest(context);
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        fallbackToActions: true,
        error: err instanceof Error ? err.message : String(err || "Unexpected server error"),
      }),
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }
}

async function handleProduceRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method Not Allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const studioSettings = body.studioSettings || {};
  const channelHandle = normalizeHandle(studioSettings.channel_handle || body.channelHandle);
  const playbook = body.playbook || {};
  const episodes = Array.isArray(body.episodes) ? body.episodes : [];
  const coveredTitles = Array.isArray(body.coveredTitles) ? body.coveredTitles : [];

  const plan = body.customPrompt
    ? {
        platform: body.platform === "youtube" ? "youtube" : "tiktok",
        production_mode:
          body.platform === "youtube"
            ? "youtube_long"
            : body.production_mode && body.production_mode !== "loop_shock_15s"
              ? body.production_mode
              : "standard_30s",
        target_duration_sec:
          body.platform === "youtube"
            ? Number(body.target_duration_sec || 240)
            : Math.max(28, Math.min(35, Number(body.target_duration_sec || 30))),
        seamless_loop: body.platform === "youtube" ? false : body.seamless_loop !== false,
        tone_intensity: body.tone_intensity || (body.platform === "youtube" ? "balanced" : "sharp"),
        theme: VALID_THEMES.has(String(body.theme || "")) ? body.theme : "power",
        source_episode_id: "",
        book_title_ar: "",
        book_title_en: "",
        author_ar: "",
        author_en: "",
        prompt: String(body.customPrompt).trim(),
        strategy_reason_ar: "إنتاج مخصص مدعوم بلجنة المحللين.",
        channel_handle: channelHandle,
      }
    : planNextEpisode({ playbook, episodes, coveredTitles, studioSettings });

  const geminiKey = String((env && env.GEMINI_API_KEY) || "").trim();
  if (!geminiKey) {
    return new Response(
      JSON.stringify({
        ok: false,
        fallbackToActions: true,
        plan,
        reason: "GEMINI_API_KEY not set in Pages runtime; dispatch GitHub Actions Autopilot workflow.",
      }),
      { status: 501, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }

  const maxFileNum = episodes.reduce((mx, e) => {
    const n = Number(e.file_number || e.script_json?.file_number || 0);
    return Number.isFinite(n) && n > mx ? n : mx;
  }, 0);
  let nextFileNumber = maxFileNum + 1;
  const supaUrl = String((env && env.SUPABASE_URL) || "").trim().replace(/\/+$/, "");
  const supaKey = String((env && env.SUPABASE_SERVICE_ROLE_KEY) || "").trim();
  if (supaUrl && supaKey) {
    try {
      const rpcRes = await fetch(`${supaUrl}/rest/v1/rpc/next_episode_number`, {
        method: "POST",
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
          "Content-Type": "application/json; charset=utf-8",
        },
        body: "{}",
      });
      if (rpcRes.ok) {
        const rpcVal = await rpcRes.json();
        const parsedNum = Number(Array.isArray(rpcVal) ? rpcVal[0] : rpcVal);
        if (Number.isInteger(parsedNum) && parsedNum > 0) {
          nextFileNumber = parsedNum;
        }
      }
    } catch {
      // Fallback to maxFileNum + 1 when RPC is temporarily unreachable
    }
  }
  const isYt = plan.platform === "youtube";
  const sceneCount = isYt ? 16 : 8;
  const wordBudget = isYt
    ? "~580 Arabic words across 16 scenes in 5 chapters"
    : "strictly 65-85 Arabic words across 7-9 rapid scenes (~26-33s total, NO author name in spoken narration — store author only in metadata.author, and finish with a provocative closing debate question ending with `؟`)";

  const directorPrompt = `You are the Lead Director & Behavioral Psychologist for "أَثَر" (${channelHandle}).
Produce a complete viral documentary script JSON for:
"${plan.prompt}"

TARGET SPECS:
- platform: "${plan.platform}", theme: "${plan.theme}", production_mode: "${plan.production_mode}", seamless_loop: ${plan.seamless_loop}, tone_intensity: "${plan.tone_intensity}"
- file_number: ${nextFileNumber}
- Book: "${plan.book_title_ar}" / "${plan.book_title_en}" | Author: "${plan.author_ar}" / "${plan.author_en}"
- Exact scenes: ${sceneCount} (Scene01..Scene${String(sceneCount).padStart(2, "0")}), budget: ${wordBudget}

CHANNEL PLAYBOOK: ${JSON.stringify(playbook)}

CONSTITUTION RULES:
1. Scene01 ("hook", archetype "hook-card", sfxCue "bass-boom"): open inside a sharp paradox/hidden cost (NEVER "في كتاب..."). Delay book_reveal to Scene02. Keep scenes urgent at 28-35s total (7-9 scenes, ~3.0-3.8s per scene) — ZERO 5-6s sluggish holds.
2. NEVER repeat consecutive scene templates. Use varied templates across 7-9 scenes: hook, book_reveal, cutout_story, comparison (Side A vs Side B), stat_timeline (concrete digit+unit like "3 ثوان"), pause_dossier (3-4 concise scene-derived clues), practical (concrete 1-2-3 steps), peak_quote.
3. ZERO GENERIC FILLER CARD COPY & OVERLAP PREVENTION: Keep "hookHeadline", "secondaryText", "steps", "dossier_items", "comparisonData", and "fieldNoteAction" crisp and SPECIFIC to the exact argument/fact spoken in THAT scene — NEVER invent vague boilerplate filler like "مؤشر الخطر الصامت", "القرار غير المعلن", or "نقطة الانكسار الأولى", and never copy raw narration verbatim.
4. EPISODE VISUAL WORLD, VISUAL MODE & CONCRETE PHOTO QUERIES:
   - Define top-level "episode_visual_world": { "setting": one cohesive physical environment for the entire episode (e.g. "dark executive negotiation room", "dimly lit psychology lab", "noir investigative desk"), "concrete_motifs": [3-5 filmable real-world objects/subjects tied to the topic], "forbidden_motifs": [off-topic visuals banned for this episode] }.
   - Every scene MUST emit:
     * "visual_mode": "photo" | "archival_person" | "graphic_only" ("archival_person" for real named people, historical events, or named university experiments with "entity_name"; "graphic_only" for pure VS duels, numbered 1-2-3 steps, book mockups, isotype human grids, and closing maxims; "photo" for concrete real-world scenes).
     * "image_query": 3-5 concrete filmable English words inside episode_visual_world (or "" when visual_mode === "graphic_only"). STRICTLY FORBIDDEN: abstract psychological phrases ("silent danger", "mental trap", "unspoken decision", "dark psychology", "cognitive bias"). Also mirror into "visual_search_query_en".
     * "entity_name": exact real person or experiment name when visual_mode === "archival_person".
   - Weave ONE crisp 1-line real-world example sentence into the script showing exactly what to say or do.
5. ${!isYt || plan.seamless_loop ? "COMPLETE PUNCHY ENDING (ZERO TRUNCATION / ZERO BLANK OUTRO): Final scene MUST use template \"peak_quote\" and archetype \"peak_quote\" (~2.5-3.4s) delivering a complete, punchy closing maxim (+ short attribution when relevant) that NEVER cuts off mid-sentence. Put the debate/confession trigger in publish_kit.pinned_comment." : "ENDING: Final scene (archetype signature-outro) and pinned_comment end with a binary either/or debate question (... أم ...؟)."}
6. PRONUNCIATION SAFETY & MINIMAL TASHKEEL: Output BOTH "narration" (clean captions, zero diacritics) AND "narration_tashkeel" (identical words/order adding minimal phonetic diacritics ONLY on foreign names and easily mispronounced Arabic words like كْرِيس فُوس and اجتماعٍ حادّ, plus Pausal Sukoon ْ before pauses ، — . ؟ …). Spell numbers in words in narration, crisp digits on card visuals.

OUTPUT STRICT JSON:
{
  "theme": "${plan.theme}",
  "title": "...",
  "cover_headline": "...",
  "cover_a_headline": "...",
  "cover_b_headline": "...",
  "subtitle": "...",
  "book_title_ar": "${plan.book_title_ar}",
  "book_title_en": "${plan.book_title_en}",
  "author_ar": "${plan.author_ar}",
  "author_en": "${plan.author_en}",
  "cover_search_query_en": "...",
  "episode_visual_world": {
    "setting": "dark executive negotiation room",
    "concrete_motifs": ["mahogany conference table", "brass fountain pen", "case dossier folder"],
    "forbidden_motifs": ["flowers", "smiling corporate group", "bright beach"]
  },
  "caption": "... + 5 Arabic hashtags",
  "pinned_comment": "...",
  "hashtags": ["#أثر", "#علم_النفس", "#تطوير_الذات", "#ملخص_كتاب", "#كتب"],
  "episode_dna": {
    "hook_pattern": "...",
    "psychological_angle": "...",
    "ending_question_type": "...",
    "topic_summary": "..."
  },
  "publish_kit": {
    "title": "...",
    "cover_text_a": "...",
    "cover_text_b": "...",
    "caption": "...",
    "pinned_comment": "..."
  },
  "coverPrompt": "...",
  "scenes": [ ... ]
}`;

  let rawScript;
  try {
    rawScript = await callGeminiJson(geminiKey, directorPrompt, 0.65);
    if (!rawScript || !Array.isArray(rawScript.scenes) || rawScript.scenes.length === 0) {
      throw new Error("Missing scenes in autopilot script");
    }
    if (!isYt) {
      const countArabicWordsInScenes = (arr) =>
        arr.reduce(
          (sum, sc) =>
            sum +
            String(sc?.narration || sc?.displayText || sc?.spokenText || "")
              .trim()
              .split(/\s+/)
              .filter(Boolean).length,
          0,
        );
      const firstWordCount = countArabicWordsInScenes(rawScript.scenes);
      if (rawScript.scenes.length < 7 || rawScript.scenes.length > 9 || firstWordCount < 65 || firstWordCount > 85) {
        const expandPrompt = `${directorPrompt}

CRITICAL LENGTH CORRECTION:
Your draft had ${rawScript.scenes.length} scenes and ${firstWordCount} words, which fails the strict athar_tiktok_ar 65-85 word budget.
Rewrite the full JSON with strictly 7 to 9 scenes and 65 to 85 total Arabic words across scenes, NO author names inside spoken narration (put author only in metadata.author), and end the closing scene with a provocative debate question ending with \`؟\`.`;
        const expanded = await callGeminiJson(geminiKey, expandPrompt, 0.55).catch(() => null);
        if (
          expanded &&
          Array.isArray(expanded.scenes) &&
          expanded.scenes.length >= 7 &&
          countArabicWordsInScenes(expanded.scenes) >= 65 &&
          countArabicWordsInScenes(expanded.scenes) <= 85
        ) {
          rawScript = expanded;
        }
      }
      if (rawScript.scenes.length > 9) {
        rawScript.scenes = rawScript.scenes.slice(0, 9);
      }
    }
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        fallbackToActions: true,
        plan,
        error: err instanceof Error ? err.message : String(err),
      }),
      { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }

  const rawWorld = rawScript.episode_visual_world && typeof rawScript.episode_visual_world === "object"
    ? rawScript.episode_visual_world
    : {};
  const episode_visual_world = {
    setting: String(rawWorld.setting || "dark investigative dossier room").trim(),
    concrete_motifs: Array.isArray(rawWorld.concrete_motifs) && rawWorld.concrete_motifs.length > 0
      ? rawWorld.concrete_motifs.map((m) => String(m || "").trim()).filter(Boolean).slice(0, 5)
      : ["dark wooden desk", "manila case file", "dramatic studio spotlight"],
    forbidden_motifs: Array.isArray(rawWorld.forbidden_motifs)
      ? rawWorld.forbidden_motifs.map((m) => String(m || "").trim()).filter(Boolean).slice(0, 8)
      : [],
  };

  // Normalize scenes cleanly (force final 9:16 scene to non-repeating peak_quote, zero blank outro cards)
  const usedQueries = new Set();
  const scenes = rawScript.scenes.map((sc, idx, arr) => {
    const sid = `Scene${String(idx + 1).padStart(2, "0")}`;
    const isLast = idx === arr.length - 1;
    const tplRaw = String(sc.template || "cutout_story").toLowerCase();
    let template = !isYt && isLast
      ? "peak_quote"
      : idx === 0
        ? "hook"
        : VALID_TEMPLATES.has(tplRaw)
          ? tplRaw
          : "cutout_story";
    const parity = enforceWordParity(
      sc.narration || sc.displayText,
      sc.narration_tashkeel || sc.spokenText,
    );
    const visual_mode = classifySceneVisualMode({
      ...sc,
      template,
      archetype: !isYt && isLast ? "peak_quote" : sc.archetype,
    });
    const entity_name = String(sc.entity_name || "").trim();
    let qEn = "";
    if (visual_mode !== "graphic_only") {
      qEn = sanitizeConcreteImageQuery(
        sc.image_query || sc.visual_search_query_en || entity_name,
        episode_visual_world,
      );
      if (!qEn || usedQueries.has(qEn.toLowerCase())) {
        qEn = sanitizeConcreteImageQuery(
          `${episode_visual_world.concrete_motifs[idx % episode_visual_world.concrete_motifs.length] || "dark dossier"} ${episode_visual_world.setting}`,
          episode_visual_world,
        );
      }
      usedQueries.add(qEn.toLowerCase());
    }
    const outSc = {
      ...sc,
      id: sid,
      template,
      archetype: !isYt && isLast
        ? "peak_quote"
        : sc.archetype || (idx === 0 ? "hook-card" : template === "book_reveal" ? "book-card" : isLast ? "signature-outro" : "cutout_story"),
      narration: parity.narration,
      narration_tashkeel: parity.narration_tashkeel,
      displayText: parity.displayText,
      spokenText: parity.spokenText,
      visual_mode,
      image_query: qEn,
      visual_search_query_en: qEn,
      ...(entity_name ? { entity_name } : {}),
      ...(template === "peak_quote" && !sc.quoteText ? { quoteText: parity.displayText } : {}),
      ...(sc.hookHeadline ? { hookHeadline: condenseCardLabel(sc.hookHeadline, parity.displayText, 5) } : {}),
      ...(sc.secondaryText ? { secondaryText: condenseCardLabel(sc.secondaryText, parity.displayText, 5) } : {}),
      ...(sc.fieldNoteAction ? { fieldNoteAction: condenseCardLabel(sc.fieldNoteAction, parity.displayText, 5) } : {}),
    };
    return outSc;
  });
  if (!isYt && scenes.length >= 3 && scenes[scenes.length - 2].template === "peak_quote") {
    const prevPrev = scenes.length >= 4 ? scenes[scenes.length - 3].template : "";
    scenes[scenes.length - 2].template = prevPrev !== "cutout_story" ? "cutout_story" : "practical";
  }

  // Run Internal 3-Persona AI Analyst Jury (`لجنة المحللين`)
  let juryDecision = buildFallbackJury(rawScript, scenes);
  try {
    const juryPrompt = `You are the Autonomous 3-Member Internal Analyst Jury ("لجنة المحللين") for Arabic channel "أَثَر" (${channelHandle}).
Evaluate the draft script using:
1. محلل الخوارزمية (Retention & Scroll-Stopper Analyst)
2. محلل السلوك والهوية (Behavioral & Comment-War Analyst)
3. المدير البصري (Visual & Thumbnail Director — pick winning Cover A or B, best Arabic title, concise Scene01 hookHeadline, and fix any weak visual_search_query_en).

DRAFT:
- Title: ${JSON.stringify(rawScript.title)}
- Cover A: ${JSON.stringify(rawScript.cover_a_headline || rawScript.cover_headline)}
- Cover B: ${JSON.stringify(rawScript.cover_b_headline)}
- Scenes: ${JSON.stringify(scenes.map((s) => ({ id: s.id, template: s.template, displayText: s.displayText, hookHeadline: s.hookHeadline, visual_search_query_en: s.visual_search_query_en })).slice(0, 8))}

Output STRICT JSON:
{
  "winning_title": "...",
  "winning_cover_variant": "A",
  "winning_cover_headline": "...",
  "winning_hook_headline": "...",
  "winning_hook_reason": "...",
  "confidence_score": 93,
  "scene_query_upgrades": [{"id": "Scene01", "visual_search_query_en": "dramatic dark portrait man shadow"}],
  "panel_notes_ar": {
    "algorithm_analyst": "...",
    "behavior_analyst": "...",
    "visual_director": "..."
  }
}`;
    const rawJury = await callGeminiJson(geminiKey, juryPrompt, 0.25);
    if (rawJury && typeof rawJury === "object") {
      const winVar = String(rawJury.winning_cover_variant || "A").toUpperCase() === "B" ? "B" : "A";
      const winTitle = cleanLabel(rawJury.winning_title) || cleanLabel(rawScript.title);
      const winCover = cleanLabel(rawJury.winning_cover_headline) || cleanLabel(winVar === "B" ? rawScript.cover_b_headline : rawScript.cover_a_headline || rawScript.cover_headline || winTitle);
      const winHook = condenseCardLabel(cleanLabel(rawJury.winning_hook_headline) || scenes[0]?.hookHeadline || winCover, scenes[0]?.displayText || "", 5);
      const conf = Math.max(68, Math.min(99, Math.round(Number(rawJury.confidence_score || 91))));
      juryDecision = {
        winning_title: winTitle,
        winning_cover_variant: winVar,
        winning_cover_headline: winCover.split(/\s+/).slice(0, 6).join(" "),
        winning_hook_headline: winHook,
        winning_hook_reason: cleanLabel(rawJury.winning_hook_reason) || juryDecision.winning_hook_reason,
        confidence_score: conf,
        scene_query_upgrades: Array.isArray(rawJury.scene_query_upgrades) ? rawJury.scene_query_upgrades : [],
        panel_notes_ar: {
          algorithm_analyst: cleanLabel(rawJury.panel_notes_ar?.algorithm_analyst) || juryDecision.panel_notes_ar.algorithm_analyst,
          behavior_analyst: cleanLabel(rawJury.panel_notes_ar?.behavior_analyst) || juryDecision.panel_notes_ar.behavior_analyst,
          visual_director: cleanLabel(rawJury.panel_notes_ar?.visual_director) || juryDecision.panel_notes_ar.visual_director,
        },
      };
    }
  } catch {
    // Keep deterministic fallback jury decision
  }

  // Auto-apply winning Jury decisions directly
  const finalTitle = juryDecision.winning_title || cleanLabel(rawScript.title) || "حلقة أثر";
  const finalCoverHl = juryDecision.winning_cover_headline || cleanLabel(rawScript.cover_headline) || finalTitle;
  const coverA = juryDecision.winning_cover_variant === "A" ? finalCoverHl : cleanLabel(rawScript.cover_a_headline || rawScript.cover_headline || finalTitle);
  const coverB = juryDecision.winning_cover_variant === "B" ? finalCoverHl : cleanLabel(rawScript.cover_b_headline || rawScript.subtitle || coverA);
  if (scenes[0] && juryDecision.winning_hook_headline) {
    scenes[0].hookHeadline = juryDecision.winning_hook_headline;
  }
  for (const upg of juryDecision.scene_query_upgrades || []) {
    const targetSc = scenes.find((s) => s.id === upg.id);
    const upgradedQ = String(upg.image_query || upg.visual_search_query_en || "").trim();
    if (targetSc && upgradedQ && targetSc.visual_mode !== "graphic_only") {
      const cleanQ = sanitizeConcreteImageQuery(upgradedQ, episode_visual_world);
      targetSc.image_query = cleanQ;
      targetSc.visual_search_query_en = cleanQ;
    }
  }

  const slug = `athar-${isYt ? "yt" : "tt"}-${Date.now().toString(36).slice(-5)}`;
  const bookSlug = (cleanLabel(plan.book_title_en || plan.book_title_ar || "autopilot")
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)) || "athar-series";

  const captionBase = cleanLabel(rawScript.publish_kit?.caption || rawScript.caption || "");
  const caption = captionBase.includes(channelHandle) ? captionBase : `${captionBase}\n\n${channelHandle}`.trim();
  const pinned_comment =
    cleanLabel(rawScript.publish_kit?.pinned_comment || rawScript.pinned_comment || "") ||
    "بصراحة: متى كانت آخر مرة التزمتَ فيها بالصمت أو دفعت ثمن حُسن ظنّك رغم التحذير الواضح؟";
  const publish_kit = {
    title: finalTitle,
    cover_text_a: coverA.split(/\s+/).slice(0, 5).join(" "),
    cover_text_b: coverB.split(/\s+/).slice(0, 5).join(" "),
    caption,
    pinned_comment,
  };

  const script_json = {
    slug,
    platform: plan.platform,
    fps: isYt ? 30 : 60,
    theme: plan.theme,
    themeMode: "auto",
    channel_handle: channelHandle,
    auto_generated: true,
    jury_decision: juryDecision,
    targetDurationSec: plan.target_duration_sec,
    production_mode: plan.production_mode,
    seamless_loop: plan.seamless_loop,
    tone_intensity: plan.tone_intensity,
    file_number: nextFileNumber,
    ...(plan.source_episode_id ? { source_episode_id: plan.source_episode_id } : {}),
    book_slug: bookSlug,
    title: finalTitle,
    coverHeadline: finalCoverHl,
    cover_a_headline: coverA,
    cover_b_headline: coverB,
    subtitle: cleanLabel(rawScript.subtitle) || scenes[0]?.displayText || finalTitle,
    voice: "ar-SA-HamedNeural",
    voice_locked: true,
    voice_config: {
      voice_engine: studioSettings?.analytics_config?.voice_engine || "auto",
      voice_locked: true,
      elevenlabs_voice_id:
        !studioSettings?.analytics_config?.elevenlabs_voice_id ||
        studioSettings?.analytics_config?.elevenlabs_voice_id === "onwK4e9ZLuTAKqWW03F9"
          ? "pNInz6obpgDQGcFmaJgB"
          : studioSettings.analytics_config.elevenlabs_voice_id,
      gemini_tts_voice:
        !studioSettings?.analytics_config?.gemini_tts_voice ||
        ["Orus", "Fenrir"].includes(studioSettings?.analytics_config?.gemini_tts_voice)
          ? "Charon"
          : studioSettings.analytics_config.gemini_tts_voice,
      edge_tts_voice: "ar-SA-HamedNeural",
    },
    book_title_ar: cleanLabel(rawScript.book_title_ar || plan.book_title_ar || ""),
    book_title_en: String(rawScript.book_title_en || plan.book_title_en || "").trim(),
    author_ar: cleanLabel(rawScript.author_ar || plan.author_ar || ""),
    author_en: String(rawScript.author_en || plan.author_en || "").trim(),
    cover_search_query_en: String(rawScript.cover_search_query_en || "").trim(),
    episode_visual_world,
    episode_dna: rawScript.episode_dna || {
      hook_pattern: "تجنب الخسارة + فجوة فضول",
      psychological_angle: plan.prompt,
      ending_question_type: plan.seamless_loop ? "حلقة لا نهائية" : "سؤال جدلي ثنائي",
      topic_summary: finalTitle,
    },
    postKit: {
      caption,
      hashtags: Array.isArray(rawScript.hashtags) && rawScript.hashtags.length ? rawScript.hashtags : ["#أثر", "#علم_النفس", "#كتب"],
      pinnedComment: pinned_comment,
    },
    publish_kit,
    scenes,
  };

  const draft = {
    slug,
    platform: plan.platform,
    theme: plan.theme,
    target_duration_sec: plan.target_duration_sec,
    production_mode: plan.production_mode,
    seamless_loop: plan.seamless_loop,
    tone_intensity: plan.tone_intensity,
    file_number: nextFileNumber,
    ...(plan.source_episode_id ? { source_episode_id: plan.source_episode_id } : {}),
    book_slug: bookSlug,
    user_prompt: plan.prompt,
    status: "script_ready",
    title: finalTitle,
    cover_headline: finalCoverHl,
    caption,
    pinned_comment,
    publish_kit,
    episode_dna: script_json.episode_dna,
    jury_decision: juryDecision,
    auto_generated: true,
    script_json,
  };

  return new Response(
    JSON.stringify({
      ok: true,
      plan,
      draft,
      jury_decision: juryDecision,
    }),
    { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } },
  );
}
