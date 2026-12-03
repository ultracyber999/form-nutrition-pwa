import type { FoodVersion } from '@form/contracts';

const MAX_QUERY_LENGTH = 180;
const MAX_CANDIDATES = 512;
const MAX_FUZZY_EXPANSIONS = 16;
const MAX_FUZZY_BUCKET = 32;
const preparationAliases = {
  raw: 'raw uncooked unprepared נא נאה גולמי גולמית',
  cooked: 'cooked מבושל מבושלת מבושלים מבושלות',
  boiled: 'boiled מורתח מורתחת מורתחים מורתחות',
  hardboiled: 'hardboiled קשה קשות קשים',
  softboiled: 'softboiled',
  baked: 'baked אפוי אפויה אפויים אפויות',
  fried: 'fried מטוגן מטוגנת מטוגנים מטוגנות',
  grilled: 'grilled גריל',
  sauteed: 'sauteed',
  broiled: 'broiled',
  rotisserie: 'rotisserie',
  roasted: 'roasted צלוי צלויה צלויים צלויות',
  steamed: 'steamed מאודה מאודים מאודות',
  poached: 'poached עלומה',
  scrambled: 'scrambled מקושקשת מקושקשות',
  braised: 'braised',
  stewed: 'stewed',
};
export type PreparationMethod = keyof typeof preparationAliases;

const methods = new Map<string, PreparationMethod>();
for (const method of Object.keys(preparationAliases) as PreparationMethod[]) {
  for (const term of preparationAliases[method].split(' ')) methods.set(term, method);
}

type IdentityRule = {
  key: string;
  aliases: string;
  starts: RegExp;
  exclude?: RegExp;
  preparationSensitive?: boolean;
};

// Classify catalog rows by their primary name. Imported aliases often name individual
// ingredients, so e.g. "חלב" on a potato mash cannot establish a milk identity.
const identities: IdentityRule[] = [
  {
    key: 'rice',
    aliases: 'rice|אורז',
    starts: /^rice(?: (?:white|brown|black|red|cooked|raw|uncooked|boiled|steamed|long|medium|short|basmati|jasmine|wild|glutinous|nfs|dry|parboiled)\b|$)|^אורז(?: |$)/,
    exclude: /\b(cereal|cream|noodles?|flour|crackers?|cakes?|bran|milk|vermicelli|mix|bowls?|pilaf|puffed|paper|pudding|risotto|restaurant|fried|chicken|beef|pork|beans|vegetables|honey|raisins|sweet|dressing|croquettes?|with fat)\b/,
    preparationSensitive: true,
  },
  {
    key: 'chicken',
    aliases: 'chicken|עוף',
    starts: /^chicken\b|^(?:חזה |ירך |כנפי )?עוף(?: |$)/,
    exclude: /\b(nuggets?|tenders?|breaded|coated|coating|batter|flour|deli|roll|loaf|sliced|patty|patties|salad|soup|sandwich|pasta|biscuit|rice|beans|vegetables|babyfood|skin only|liver|heart|giblets?|gizzards?|bones?|backs?|neck|feet|frame|broth|stock|marinade|with sauce|with added solution|seasoning|seasoned|fast food|restaurant|bbq)\b/,
    preparationSensitive: true,
  },
  {
    key: 'egg',
    aliases: 'egg|eggs|ביצה|ביצים',
    starts: /^eggs?\b|^(?:ביצה|ביצים)(?: |$)/,
    exclude: /\b(whites?|yolks?|substitute|powder|dried|frozen|pickled|noodles?|salad|rolls?|sandwich|nog|quail|duck|turkey|goose|fast food|restaurant)\b/,
    preparationSensitive: true,
  },
  {
    key: 'milk',
    aliases: 'milk|חלב|cow milk|cows milk|חלב פרה',
    starts: /^milk\b|^חלב(?: |$)/,
    exclude: /\b(almond|soy|oat|rice|coconut|human|goat|sheep|buffalo|substitute|dry|powder|canned|condensed|evaporated|buttermilk|chocolate|flavored|pudding|cocoa|shake|kefir|filled|sweetened|malted|cereal|bar|custard|with rice|with sugar)\b/,
  },
  {
    key: 'bread',
    aliases: 'bread|לחם',
    starts: /^bread\b|^(?:white|whole wheat|whole grain|rye|multigrain) bread\b|^לחם(?: |$)/,
    exclude: /\b(pudding|sticks?|crumbs?|stuffing|mix|dough|sandwich|raisins|banana|garlic|pita|naan|flatbread|tortillas?|bagels?|muffins?|rolls?|buns?|crackers?)\b/,
  },
  {
    key: 'potato',
    aliases: 'potato|potatoes|תפוח אדמה|תפוחי אדמה|תפו א|תפוא',
    starts: /^potato(?:es)?\b|^תפוחי? אדמה(?: |$)/,
    exclude: /\b(sweet|salad|chips?|fries|french|wedges|hash|mashed|scalloped|flour|soup|flakes|granules|starch|pancakes?|skins?|skin only|peel only|puffs?|tots?|patty|patties|sticks?|flavo[u]red|au gratin|dumplings?|souffle|casserole|pudding)\b/,
    preparationSensitive: true,
  },
  {
    key: 'sweet-potato',
    aliases: 'sweet potato|sweet potatoes|בטטה|בטטות',
    starts: /^sweet potato(?:es)?\b|^בטט(?:ה|ות)(?: |$)/,
    exclude: /\b(chips?|fries|french|pie|casserole|puffs?|flour|salad|mashed)\b/,
    preparationSensitive: true,
  },
  {
    key: 'hummus',
    aliases: 'hummus|humus|humos|khomos|חומוס|ממרח חומוס',
    starts: /^hummus\b|^חומוס(?: |$)/,
    exclude: /\b(flavored|sandwich|salad)\b/,
  },
  {
    key: 'chickpea',
    aliases: 'chickpea|chickpeas|garbanzo|garbanzo beans|גרגירי חומוס|גרגרי חומוס|חומוס גרגרי',
    starts: /^chickpeas?\b|^garbanzo\b|^גרגי?רי חומוס(?: |$)/,
    exclude: /\b(puffed|flour|pasta|salad)\b/,
  },
  {
    key: 'oil',
    aliases: 'oil|שמן',
    starts: /^oil\b|^\w+ oil\b|^שמן(?: |$)/,
    exclude: /\b(dressing|mayonnaise|sauce|blend|spray|substitute)\b/,
  },
  {
    key: 'olive-oil',
    aliases: 'olive oil|שמן זית',
    starts: /^oil olive\b|^olive oil\b|^שמן זית(?: |$)/,
    exclude: /\b(dressing|mayonnaise|sauce|blend|spray|substitute)\b/,
  },
  {
    key: 'banana',
    aliases: 'banana|bananas|בננה|בננות',
    starts: /^bananas?\b|^בננ(?:ה|ות)(?: |$)/,
    exclude: /\b(chips?|juice|shake|pudding|bread|muffin|dessert|freeze dried|dehydrated|powder|dried|nectar|flavored)\b/,
  },
  {
    key: 'apple',
    aliases: 'apple|apples|תפוח|תפוחים|תפוח עץ',
    starts: /^apples?\b|^תפוח(?:ים| עץ)?(?: |$)/,
    exclude: /\b(juice|cider|sauce|chips?|pie|cobbler|butter|dried|dehydrated|dessert|candied|nectar|salad)\b|אדמה/,
  },
  {
    key: 'peach',
    aliases: 'peach|peaches|אפרסק|אפרסקים',
    starts: /^peach(?:es)?\b|^אפרסק(?:ים)?(?: |$)/,
    exclude: /\b(nectar|juice|pie|cobbler|butter|dessert)\b/,
  },
  {
    key: 'fig',
    aliases: 'fig|figs|תאנה|תאנים',
    starts: /^figs?\b|^תאנ(?:ה|ים)(?: |$)/,
    exclude: /\b(bar|bars|cookies?|jam)\b/,
  },
  {
    key: 'date',
    aliases: 'date|dates|תמר|תמרים',
    starts: /^dates?\b|^תמר(?:ים)?(?: |$)/,
    exclude: /\b(paste|syrup|pieces|bread|cookies?|bar)\b/,
  },
  {
    key: 'carrot',
    aliases: 'carrot|carrots|גזר|גזרים',
    starts: /^carrots?\b|^גזר(?:ים)?(?: |$)/,
    exclude: /\b(cake|juice|soup|salad|babyfood|dehydrated|powder)\b/,
  },
  {
    key: 'broccoli',
    aliases: 'broccoli|ברוקולי',
    starts: /^broccoli\b|^ברוקולי(?: |$)/,
    exclude: /\b(raab|rabe|soup|casserole|salad|cheese|cauliflower|sauce|pasta)\b/,
  },
  {
    key: 'onion',
    aliases: 'onion|onions|בצל|בצלים',
    starts: /^onions?\b|^בצל(?:ים)?(?: |$)/,
    exclude: /\b(rings?|soup|powder|flakes|dried|dehydrated|dip|breaded|battered)\b/,
  },
  {
    key: 'garlic',
    aliases: 'garlic|שום',
    starts: /^garlic\b|^שום(?: |$)/,
    exclude: /\b(powder|bread|sauce|paste|oil|dried|dehydrated)\b/,
  },
  {
    key: 'tuna',
    aliases: 'tuna|tuna fish|טונה',
    starts: /^(?:fish )?tuna\b|^טונה(?: |$)/,
    exclude: /\b(salad|casserole|cake|patty|noodle|rice|mayonnaise|sauce|sandwich)\b/,
  },
  {
    key: 'salmon',
    aliases: 'salmon|סלמון',
    starts: /^(?:fish )?salmon\b|^סלמון(?: |$)/,
    exclude: /\b(liver|nuggets?|breaded|cake|patty|salad|mayonnaise|sauce|sandwich)\b/,
    preparationSensitive: true,
  },
  {
    key: 'cottage-cheese',
    aliases: 'cottage|cottage cheese|קוטג|קוטג׳',
    starts: /^(?:cheese cottage|cottage cheese)\b|^קוטג(?: |$)/,
    exclude: /\b(vegetables|fruit|pineapple)\b/,
  },
  {
    key: 'parmesan',
    aliases: 'parmesan|parmesan cheese|פרמזן',
    starts: /^(?:cheese parmesan|parmesan cheese)\b|^פרמזן(?: |$)/,
    exclude: /\b(sauce|bread|pasta)\b/,
  },
  {
    key: 'flour',
    aliases: 'flour|קמח',
    starts: /^flour\b|^wheat flour\b|^קמח(?: |$)/,
    exclude: /\b(mix|cake mix)\b/,
  },
  {
    key: 'yogurt',
    aliases: 'yogurt|yoghurt|יוגורט',
    starts: /^yog(?:h)?urt\b|^יוגורט(?: |$)/,
    exclude: /\b(parfait|smoothie|frozen|dip|dressing|drink|juice|beverage|dessert)\b/,
  },
  {
    key: 'lentil',
    aliases: 'lentil|lentils|עדשים',
    starts: /^lentils?\b|^עדשים(?: |$)/,
    exclude: /\b(soup|salad|chips?|flour|pasta|sprouted)\b/,
    preparationSensitive: true,
  },
  {
    key: 'quinoa',
    aliases: 'quinoa|קינואה',
    starts: /^quinoa\b|^קינואה(?: |$)/,
    exclude: /\b(puffed|flour|salad|pasta|cereal)\b/,
    preparationSensitive: true,
  },
  {
    key: 'avocado',
    aliases: 'avocado|avocados|אבוקדו',
    starts: /^avocados?\b|^אבוקדו(?: |$)/,
    exclude: /\b(oil|dip|spread|salad|dressing|sandwich)\b/,
  },
  {
    key: 'oat',
    aliases: 'oats|oat|rolled oats|שיבולת שועל|שבולת שועל|קוואקר',
    starts: /^oats?\b|^שיבולת שועל(?: |$)/,
    exclude: /\b(milk|flour|puffed|bran|cereal|cookies?)\b/,
  },
  {
    key: 'pasta',
    aliases: 'pasta|פסטה',
    starts: /^pasta\b|^פסטה(?: |$)/,
    exclude: /\b(salad|sauce|cheese|meat|vegetables|soup|filled|stuffed|chicken)\b/,
  },
  {
    key: 'waffle', aliases: 'waffle|waffles|וופל|וופלים',
    starts: /^waffles?\b|^וופל(?:ים)?(?: |$)/,
    exclude: /\b(cookies?|cereal|ice cream|sandwich|cone|bowl)\b/,
  },
  {
    key: 'tahini', aliases: 'tahini|sesame butter|sesame paste|טחינה|טחינה גולמית',
    starts: /^tahini\b|^seeds sesame butter tahini\b|^sesame butter\b|^טחינה(?: |$)/,
    exclude: /\b(dressing|sauce|dip|cookie|cookies|candy|halva)\b/,
  },
  {
    key: 'pita', aliases: 'pita|פיתה|פיטה',
    starts: /^bread pita\b|^pita\b|^פיתה(?: |$)/,
    exclude: /\b(chips?|crackers?|fruit|sandwich|pizza|filling)\b/,
  },
  {
    key: 'tofu', aliases: 'tofu|טופו',
    starts: /^tofu\b|^טופו(?: |$)/,
    exclude: /\b(yogurt|mayonnaise|sauce|dressing|sandwich|jerky)\b/,
  },
  {
    key: 'tomato', aliases: 'tomato|tomatoes|עגבניה|עגבניות',
    starts: /^tomato(?:es)?\b|^עגבניות?(?: |$)/,
    exclude: /\b(juice|sauce|paste|puree|ketchup|canned|sun.?dried|soup|salad|stewed|scalloped|pickled|with green chilies|vegetable juice)\b/,
    preparationSensitive: true,
  },
  {
    key: 'cucumber', aliases: 'cucumber|cucumbers|מלפפון|מלפפונים',
    starts: /^cucumbers?\b|^מלפפונים?(?: |$)/,
    exclude: /\b(pickles?|salad|namasu|sandwich|cooked|dressing)\b/,
  },
  {
    key: 'coffee', aliases: 'coffee|black coffee|קפה|קפה שחור',
    starts: /^coffee\b|^קפה(?: |$)/,
    exclude: /\b(creamer|substitute|cake|candies?|ice cream|liqueur|flavored|instant with|sweetened|dessert|shake|beans?)\b/,
  },
  {
    key: 'dark-chocolate', aliases: 'dark chocolate|שוקולד מריר',
    starts: /^chocolate dark\b|^dark chocolate\b|^candies.*dark chocolate\b|^שוקולד מריר(?: |$)/,
    exclude: /\b(coffee beans|covered|with nuts|candy.*other|filled|bar with)\b/,
  },
  {
    key: 'peanut-butter', aliases: 'peanut butter|חמאת בוטנים|ממרח בוטנים',
    starts: /^peanut butter\b|^חמאת בוטנים(?: |$)/,
    exclude: /\b(cookie|cookies|candy|candies|cereal|granola|bar|bars|snacks?|fudge|cups?|wafers?|filled|coating|pretzel|cracker|jelly)\b/,
  },
  {
    key: 'white-cheese', aliases: 'white cheese|גבינה לבנה|גבינות לבנות',
    starts: /^cheese (?:feta|ricotta|white|fresh|dry white|queso fresco|queso blanco)\b|^cream cheese\b|^גבינה לבנה(?: |$)/,
    exclude: /\b(spread|frosting|dip|sauce|restaurant|dessert|with fruit)\b/,
  },
  {
    key: 'yellow-cheese', aliases: 'yellow cheese|גבינה צהובה|גבינות צהובות',
    starts: /^cheese (?:cheddar|swiss|gouda|edam|american cheddar)\b|^גבינה צהובה(?: |$)/,
    exclude: /\b(snacks?|crackers?|pretzel|spread|imitation|babyfood|potatoes|pasteurized process)\b/,
  },
];

const fillers = new Set(['אכלתי', 'הוסף', 'ate', 'add', 'gram', 'grams', 'גרם', 'גר', 'g', 'of', 'the', 'a', 'an', 'של', 'in', 'cup', 'slice', 'piece', 'pieces', 'serving', 'servings', 'spread', 'half', 'fresh', 'fillet', 'טרי', 'טרייה', 'טריה', 'after', 'cooking', 'percent', 'כוס', 'פרוסת', 'פרוסה', 'חצי', 'ממרח', 'פילה', 'אחוז', 'אחרי', 'בישול', 'עם', 'ב']);
const modifierAliases = new Map<string, string>(Object.entries({
  חזה: 'breast', חזות: 'breast', breasts: 'breast', ירך: 'thigh', ירכיים: 'thigh', thighs: 'thigh',
  כנפיים: 'wing', כנפי: 'wing', wings: 'wing', שוק: 'drumstick', drumsticks: 'drumstick',
  לבן: 'white', לבנה: 'white', חום: 'brown', חומה: 'brown', בסמטי: 'basmati',
  מלא: 'whole', מלאה: 'whole', מלאים: 'whole', מלאות: 'whole', מדגנים: 'grain', מדגן: 'grain', מחיטה: 'wheat', שלמה: 'whole', שלמות: 'whole', חיטה: 'wheat', גרעינים: 'grain',
  קלוי: 'toasted', קלויה: 'toasted', טוסט: 'toasted', טרי: 'fresh', טרייה: 'fresh', טריה: 'fresh',
  טבעי: 'plain', טבעית: 'plain', חופשי: 'free', יווני: 'greek', יוונית: 'greek',
  זית: 'olive', כתית: 'virgin', מעולה: 'extra', מגהול: 'medjool', וניל: 'vanilla',
  קפוא: 'frozen', קפואה: 'frozen', קפואים: 'frozen', מיובש: 'dried', מיובשים: 'dried', מיובשות: 'dried',
  צהוב: 'yellow', צהובה: 'yellow', אדום: 'red', אדומה: 'red',
  רזה: 'skim', nonfat: 'skim', lowfat: 'lowfat', ללא: 'without',
  skinless: 'skinless', skinned: 'skinless', chickpea: 'chickpeas',
  מקולף: 'peeled', מקולפת: 'peeled', מקולפים: 'peeled',
  במים: 'water', בשמן: 'oil', שחור: 'black', מריר: 'dark', נטול: 'without', שימורים: 'canned', מקמח: 'wheat', נמס: 'instant', כתומות: 'red', כתום: 'red',
}));
const chickenCuts = ['breast', 'thigh', 'wing', 'drumstick'];
const defineSeparators = /[^\p{L}\p{N}%]+/gu;

function normalized(text: string): string {
  return text.replace(/חֻמּ?וּס/g, 'חומוס').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/[׳'’`]/g, '')
    .replace(defineSeparators, ' ')
    .trim();
}

function words(text: string): string[] {
  return text ? text.split(' ') : [];
}

const aliasIndex = new Map<string, string>();
const ruleByKey = new Map<string, IdentityRule>();
for (const rule of identities) {
  ruleByKey.set(rule.key, rule);
  for (const alias of rule.aliases.split('|')) aliasIndex.set(normalized(alias), rule.key);
}

type Query = {
  text: string;
  identity: string | null;
  terms: string[];
  preparation: PreparationMethod[];
  valid: boolean;
  percentSpecified: boolean;
};

function indexedConcept(tokens: string[], start: number): [identity: string, length: number] | undefined {
  for (let size = Math.min(3, tokens.length - start); size > 0; size--) {
    const identity = aliasIndex.get(tokens.slice(start, start + size).join(' '));
    if (identity) return [identity, size];
  }
}

function parseQuery(input: string): Query {
  const text = normalized(input
    .replace(/-?\d+(?:[.,]\d+)?\s*(?:grams?\b|g\b|גרם|גר[׳'])/giu, ' ')
    .replace(/לא\s+מבושל(?:ת|ים|ות)?(?=$|\s)|\bnot\s+cooked\b/giu, ' raw ')
    .replace(/(?:בלי|ללא)\s+עור(?=$|\s)/g, ' skinless ')
    .replace(/(?:בלי|ללא)\s+שמן(?=$|\s)/g, ' plain ')
    .replace(/\b(?:without|with no|no)\s+oil\b/gi, ' plain ')
    .replace(/(?:בלי|ללא)\s+מלח(?=$|\s)/g, ' without salt ')
    .replace(/\b(?:without|with no|no)\s+salt\b/gi, ' without salt ')
    .replace(/\bafter cooking\b/gi, ' cooked ')
    .replace(/(?:אחרי|לאחר)\s+בישול/g, ' מבושל ')
    .replace(/(?:^|\s)(?:0|zero|אפס)\s+(?:percent|אחוז)(?=$|\s)/gi, ' nonfat ')
    .replace(/(?:^|\s)(?:3|three|שלושה|שלוש)\s+(?:percent|אחוז)(?=$|\s)/gi, ' whole ')
    .replace(/(?:^|\s)(?:5|five|חמישה|חמש)\s+(?:percent|אחוז)(?=$|\s)/gi, ' full ')
    .replace(/(?:^|\s)(?:70|שבעים)\s+(?:percent|אחוז)(?=$|\s)/gi, ' ')
    .replace(/^\s*\d+\s+(?!\S*(?:%|percent|אחוז))/i, ' ')
    .replace(/(?<!\d)0%(?!\d)/g, ' nonfat ')
    .replace(/(?<!\d)3%(?!\d)/g, ' whole ')
    .replace(/(?<!\d)5%(?!\d)/g, ' full ')
    .replace(/\b(hard|soft)[\s-]+boiled\b/gi, '$1boiled'));
  const tokens = words(text);
  const terms: string[] = [];
  const preparation = new Set<PreparationMethod>();
  let identity: string | null = null;
  let valid = tokens.length <= 16 && input.length <= MAX_QUERY_LENGTH;
  const percentSpecified = /(?:\d+(?:[.,]\d+)?\s*%|(?<!\d)(?:0|3|5|zero|three|five)\s+percent\b|(?<!\d)(?:0|3|5|אפס|שלושה|שלוש|חמישה|חמש)\s+אחוז)/i.test(input);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token || fillers.has(token)) continue;
    if (identity === 'tuna' && token === 'oil') {
      terms.push('oil');
      continue;
    }
    // Match longer bilingual food names before single words, e.g. תפוח אדמה and olive oil.
    const alias = indexedConcept(tokens, i);
    if (alias) {
      const [found, length] = alias;
      if (identity && identity !== found) valid = false;
      identity = found;
      i += length - 1;
      continue;
    }
    const method = methods.get(token);
    if (method) preparation.add(method);
    else terms.push(modifierAliases.get(token) ?? token);
  }
  if ((preparation.has('raw') && preparation.size > 1) || terms.includes('not') || terms.includes('לא')) valid = false;
  if (identity === 'flour' && terms.includes('whole') && !terms.includes('wheat')) terms.push('wheat');
  if (identity === 'bread' && tokens.some(token => /^מלא(?:ה|ים|ות)?$/.test(token)) && !terms.includes('grain')) terms.push('wheat');
  if (identity === 'bread' && !terms.includes('whole') && terms.includes('wheat')) valid = false;
  if (identity === 'egg' && terms.includes('whole')) terms.splice(terms.indexOf('whole'), 1);
  if (identity === 'coffee' && terms.includes('black')) terms.splice(terms.indexOf('black'), 1);
  if ((identity === 'rice' || identity === 'tofu') && terms.includes('plain')) terms.splice(terms.indexOf('plain'), 1);
  if (identity === 'lentil' && terms.includes('red')) terms.splice(terms.indexOf('red'), 1);
  return { text, identity, terms: [...new Set(terms)], preparation: [...preparation], valid, percentSpecified };
}

export type FoodQueryAnalysis = { tokens: string[]; preparation: 'raw' | 'cooked' | null; hasPreparationEvidence: boolean };
export function analyzeFoodQuery(query: string): FoodQueryAnalysis {
  const parsed = parseQuery(query);
  const preparation = parsed.preparation.includes('raw') ? 'raw' : parsed.preparation.length ? 'cooked' : null;
  return { tokens: [...(parsed.identity ? [parsed.identity] : []), ...parsed.terms], preparation, hasPreparationEvidence: preparation !== null };
}

function catalogPreparation(name: string, food: FoodVersion, identity: string | null): PreparationMethod[] {
  // "Fried, from raw" describes the input to the recipe. "Fried ... unprepared"
  // and dry parboiled rice are not equivalent to either a raw or ready-to-eat row.
  const inputStripped = name.replace(/\bfrom (?:pre cooked|precooked|raw|fresh)\b/g, '')
    .replace(/\b(hard|soft) boiled\b/g, '$1boiled');
  const tokens = words(inputStripped);
  const evidence = new Set(tokens.map(token => methods.get(token)).filter(value => value !== undefined));
  if (/\b(uncooked|unprepared|dry)\b/.test(inputStripped) && (evidence.has('fried') || /\b(parboiled|precooked|pre cooked)\b/.test(inputStripped))) return [];
  if (evidence.has('raw') || food.preparationState === 'raw') return ['raw'];
  if (evidence.has('hardboiled') || evidence.has('softboiled')) evidence.add('boiled');
  if (/\bdry\b/.test(inputStripped) && identity && ['rice', 'chickpea', 'lentil', 'pasta'].includes(identity)) return ['raw'];
  if (evidence.size || food.preparationState === 'cooked') return [...new Set<PreparationMethod>(['cooked', ...evidence])];
  return [];
}

function macroPenalty(food: FoodVersion): number {
  return Object.values(food.nutrients).filter(value => value === null).length * 0.5;
}

type IndexedFood = {
  food: FoodVersion;
  name: string;
  names: Set<string>;
  tokens: Set<string>;
  identity: string | null;
  preparation: PreparationMethod[];
  chickenCut: string | null;
  baseScore: number;
};

function describeFood(food: FoodVersion): IndexedFood {
  const name = normalized(food.name);
  const names = new Set([name, ...Object.values(food.localizedNames ?? {}).map(normalized)]);
  // For sources with user-maintained aliases, retain exact alias and brand search.
  if (food.source.provider !== 'usda-fdc') {
    for (const alias of food.aliases) names.add(normalized(alias));
  }
  const matchedRules = identities.filter(rule => rule.starts.test(name) && !rule.exclude?.test(name));
  const identity = matchedRules.find(rule => rule.key === 'olive-oil')?.key ?? matchedRules[0]?.key ?? null;
  const tokens = new Set(words(name).map(token => modifierAliases.get(token) ?? token));
  if (!identity) {
    for (const alternative of names) {
      for (const token of words(alternative)) tokens.add(modifierAliases.get(token) ?? token);
    }
  }
  for (const token of words(normalized(food.brand ?? ''))) tokens.add(token);
  if (tokens.has('whole') && tokens.has('wheat')) tokens.add('grain');
  if (/\b(?:low fat|lowfat)\b/.test(name)) tokens.add('lowfat');
  if (/\b(?:skim|nonfat|non fat|fat free)\b/.test(name)) tokens.add('skim');
  if (/\bskin not eaten\b/.test(name)) tokens.add('skinless');
  if (/\bwithout skin\b/.test(name)) tokens.add('skinless');
  const preparation = catalogPreparation(name, food, identity);

  let baseScore = macroPenalty(food) + Math.min(words(name).length, 30) * 0.13;
  if (food.brand) baseScore += 0.9;
  if (/\b(with|made with) (?:added )?(?:butter|margarine|oil|sugar|milk|coconut|cheese|cream|sour cream|meat|chili|vegetables)\b|\bfat added\b/.test(name)) baseScore += 4;
  if (/\b(flavo[u]red|flavo[u]r|sweetened|frozen|sprouted|parboiled|instant|fortified|powder|toasted|canned|dried|nfs)\b/.test(name)) baseScore += 0.65;
  if (/\b(skin or coating|skin eaten|meat and skin)\b/.test(name)) baseScore += 1.25;
  if (/\b(?:skin only|skin without|skin with|peel only|white only|yolk only|meat and skin with)\b/.test(name)) baseScore += 9;
  if (identity === 'chicken' && /\b(?:skinless|skin not eaten|meat only)\b/.test(name)) baseScore -= 0.6;
  if (identity === 'chicken' && preparation.includes('fried')) baseScore += 0.8;
  if (identity === 'rice' && /\b(?:glutinous|wild)\b/.test(name)) baseScore += 1;
  if (identity === 'rice' && /\bas ingredient\b/.test(name)) baseScore += 0.7;
  if (['apple', 'banana', 'peach', 'fig', 'avocado', 'carrot', 'broccoli', 'onion', 'garlic', 'salmon'].includes(identity ?? '')) {
    if (preparation.length && !preparation.includes('raw')) baseScore += 1;
  }
  if (identity === 'egg' && /\bwhole\b/.test(name)) baseScore -= 0.5;
  if (identity === 'egg' && /\bomelet\b/.test(name)) baseScore += 1;
  if (identity === 'milk' && /\bwhole\b/.test(name)) baseScore -= 0.6;
  if (identity === 'milk' && /\blactose free\b/.test(name)) baseScore += 1;
  if (identity === 'hummus' && /\bcommercial\b/.test(name)) baseScore -= 0.15;
  if (identity === 'milk' && /3 25% milkfat/.test(name)) baseScore -= 2.0;
  if (identity === 'cottage-cheese' && /\bfull fat\b/.test(name)) baseScore -= 0.7;
  if (identity === 'yogurt') {
    if (/\bplain\b/.test(name)) baseScore -= 0.75;
    if (/\b(?:chocolate|fruit|vanilla|strawberry|flavored|parfait)\b/.test(name)) baseScore += 2.4;
    if (/\bgreek\b/.test(name)) baseScore += 0.2;
  }
  if (identity === 'tofu') {
    if (/\bfried\b/.test(name)) baseScore += 2.2;
    if (/\b(?:raw|regular|firm)\b/.test(name)) baseScore -= 0.35;
  }
  if (identity === 'coffee' && /\b(?:cappuccino|latte|cuban|macchiato|mocha)\b/.test(name)) baseScore += 2.5;
  if (identity === 'dark-chocolate') {
    if (/\bcacao solids\b/.test(name)) baseScore -= 0.6;
    if (/^dark chocolate candy/.test(name)) baseScore += 0.8;
  }
  if (identity === 'salmon' && /\b(?:smoked|canned)\b/.test(name)) baseScore += 3;
  if (identity === 'peanut-butter' && /^peanut butter(?:, creamy)?$/.test(name)) baseScore -= 0.5;
  if (identity === 'tomato' && /\braw\b/.test(name)) baseScore -= 0.5;
  return {
    food, name, names, tokens, identity, preparation, baseScore,
    chickenCut: identity === 'chicken' ? chickenCuts.find(cut => tokens.has(cut)) ?? null : null,
  };
}

export type FoodDiscoverMatch = {
  food: FoodVersion;
  score: number;
  preparation: PreparationMethod[];
  identity: string | null;
};

export type FoodDiscoveryResult = {
  status: 'resolved' | 'ambiguous' | 'no-match';
  matches: FoodDiscoverMatch[];
  candidateCount: number;
};

const noMatch = (): FoodDiscoveryResult => ({ status: 'no-match', matches: [], candidateCount: 0 });

function addPosting<Key, Value>(index: Map<Key, Set<Value>>, key: Key, value: Value) {
  const existing = index.get(key);
  if (existing) existing.add(value);
  else index.set(key, new Set([value]));
}

const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const compareRows = (a: IndexedFood, b: IndexedFood) => a.baseScore - b.baseScore
  || compareText(a.name, b.name) || compareText(a.food.id, b.food.id);

function deletionKeys(token: string): Set<string> {
  return new Set(Array.from(token, (_, i) => token.slice(0, i) + token.slice(i + 1)));
}

function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  let offset = 0;
  while (offset < shorter.length && shorter[offset] === longer[offset]) offset++;
  const skipInShorter = a.length === b.length ? 1 : 0;
  return shorter.slice(offset + skipInShorter) === longer.slice(offset + 1);
}

function isValidGtin(value: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)) return false;
  const digits = Array.from(value, Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((total, digit, i) => total + digit * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

export class FoodDiscoveryService {
  private readonly byIdentity = new Map<string, Set<IndexedFood>>();
  private readonly byPreparation = new Map<PreparationMethod, Set<IndexedFood>>();
  private readonly byToken = new Map<string, Set<IndexedFood>>();
  private readonly byBarcode = new Map<string, Set<IndexedFood>>();
  private readonly spelling = new Map<string, Set<string>>();
  private readonly prefixes = new Map<string, Set<string>>();

  private readonly foods: readonly FoodVersion[];

  constructor(foods: readonly FoodVersion[]) {
    this.foods = foods;
    for (const row of foods.map(describeFood).sort(compareRows)) {
      if (row.identity) addPosting(this.byIdentity, row.identity, row);
      if (row.identity === 'olive-oil') addPosting(this.byIdentity, 'oil', row);
      for (const method of row.preparation) addPosting(this.byPreparation, method, row);
      for (const token of row.tokens) addPosting(this.byToken, token, row);
      if (row.food.gtin && isValidGtin(row.food.gtin)) addPosting(this.byBarcode, row.food.gtin, row);
    }
    for (const token of [...this.byToken.keys(), ...aliasIndex.keys()].sort(compareText)) {
      if (!/^[a-zא-ת]{4,24}$/.test(token)) continue;
      for (const key of deletionKeys(token)) addPosting(this.spelling, key, token);
      for (let length = 3; length <= Math.min(7, token.length - 1); length++) {
        addPosting(this.prefixes, token.slice(0, length), token);
      }
    }
  }

  private barcodeRow(code: string): IndexedFood | undefined {
    const rows = this.byBarcode.get(code.trim());
    return rows?.size === 1 ? rows.values().next().value : undefined;
  }

  lookupBarcode(code: string): FoodVersion | null {
    return this.barcodeRow(code)?.food ?? null;
  }

  barcodeCollisionCount(): number {
    return [...this.byBarcode.values()].filter(rows => rows.size > 1).length;
  }

  private fuzzyTokens(term: string): string[] {
    if (!/^[a-zא-ת]{5,24}$/.test(term)) return [];
    const keys = deletionKeys(term);
    const matches = new Set<string>();
    for (const key of [...keys, term]) {
      if (keys.has(key) && (this.byToken.has(key) || aliasIndex.has(key))) matches.add(key);
      const bucket = this.spelling.get(key);
      if (!bucket || bucket.size > MAX_FUZZY_BUCKET) continue;
      for (const token of bucket) if (oneEditApart(term, token)) matches.add(token);
      if (matches.size > MAX_FUZZY_EXPANSIONS) return [];
    }
    return [...matches];
  }

  discover(query: string, limit = 30): FoodDiscoveryResult {
    if (query.length > MAX_QUERY_LENGTH) return noMatch();
    const raw = query.trim();
    if (/^\d{6,14}$/.test(raw)) {
      const row = this.barcodeRow(raw);
      return row ? { status: 'resolved', matches: limit > 0 ? [this.match(row, 0)] : [], candidateCount: 1 } : noMatch();
    }
    const intent = parseQuery(raw);
    if (!intent.valid || (!intent.identity && !intent.terms.length)) return noMatch();

    const missing = intent.terms.filter(term => !this.byToken.has(term));
    if (missing.length > 1) return noMatch();
    let weak = false;
    if (missing[0]) {
      const term = missing[0];
      const fuzzy = this.fuzzyTokens(term);
      const prefix = !intent.identity && intent.terms.length === 1 && !intent.preparation.length ? this.prefixes.get(term) : undefined;
      const options = fuzzy.length ? fuzzy : prefix && prefix.size <= MAX_FUZZY_EXPANSIONS ? [...prefix] : [];
      const distinct = new Set(options.map(option => aliasIndex.get(option) ?? option));
      // Refuse to guess between different spellings or weaken a preparation constraint.
      if (distinct.size !== 1 || !options[0] || methods.has(options[0])) return noMatch();
      const replacement = options[0];
      const identity = aliasIndex.get(replacement);
      if (identity && intent.identity && identity !== intent.identity) return noMatch();
      intent.identity ??= identity ?? null;
      intent.terms = intent.terms.flatMap(value => value !== term ? [value] : identity ? [] : [replacement]);
      weak = true;
    }

    const required = [
      ...(intent.identity ? [this.byIdentity.get(intent.identity)] : []),
      ...intent.terms.map(term => this.byToken.get(term)),
      ...intent.preparation.map(method => this.byPreparation.get(method)),
    ];
    if (required.some(posting => !posting)) return noMatch();
    const postings = required.filter(posting => posting !== undefined).sort((a, b) => a.size - b.size);
    const smallest = postings[0];
    if (!smallest) return noMatch();
    const rows: Array<{ row: IndexedFood; score: number }> = [];
    let truncated = false;
    for (const row of smallest) {
      if (!postings.every(posting => posting.has(row))) continue;
      if (rows.length >= MAX_CANDIDATES) {
        truncated = true;
        break;
      }
      let score = row.baseScore;
      if (row.names.has(intent.text)) score -= 2;
      if (intent.identity === 'chicken' && intent.terms.includes('breast') && row.chickenCut !== 'breast') continue;
      if (intent.identity === 'oil' && row.identity === 'olive-oil') score += 0.1;
      if (intent.identity === 'potato' && /^potato(?:es)? (?:raw |boiled |baked )?skin\b/.test(row.name)) continue;
      rows.push({ row, score });
    }
    rows.sort((a, b) => a.score - b.score || compareRows(a.row, b.row));
    const best = rows[0];
    if (!best) return noMatch();
    const matchedPreparations = new Set(rows.map(({ row }) => row.preparation.includes('raw') ? 'raw' : row.preparation.includes('cooked') ? 'cooked' : 'unknown'));
    const requestedPercent = raw.match(/(\d+(?:[.,]\d+)?)\s*%/)?.[1]?.replace(',', '.') ?? (intent.percentSpecified ? 'semantic' : undefined);
    const percentExact = !requestedPercent || (requestedPercent === '0'
      ? /\b(?:nonfat|non fat|fat free|skim)\b/.test(best.row.name)
      : requestedPercent === 'semantic'
        ? (/(?:^|\s)(?:0|zero|אפס)\s+(?:percent|אחוז)(?=$|\s)/i.test(raw) && /\b(?:nonfat|non fat|fat free|skim)\b/.test(best.row.name))
        : best.row.name.includes(`${requestedPercent}%`));
    const ambiguous = weak || truncated || !percentExact
      || (intent.identity === 'chicken' && !intent.terms.some(term => chickenCuts.includes(term)))
      || (!intent.preparation.length && !!ruleByKey.get(intent.identity ?? '')?.preparationSensitive && matchedPreparations.size > 1)
      || ((intent.identity === 'white-cheese' || intent.identity === 'yellow-cheese' || intent.identity === 'oil') && intent.terms.length === 0)
      || (!intent.identity && (!best.row.names.has(intent.text)
        || rows.slice(1).some(({ row }) => row.names.has(intent.text))));
    return {
      status: ambiguous ? 'ambiguous' : 'resolved',
      matches: rows.slice(0, Math.max(0, limit)).map(({ row, score }) => this.match(row, score)),
      candidateCount: rows.length,
    };
  }

  private match(row: IndexedFood, score: number): FoodDiscoverMatch {
    return { food: row.food, score, preparation: [...row.preparation], identity: row.identity };
  }

  search(query: string, limit = 30): FoodVersion[] {
    if (!query.trim()) return this.foods.slice(0, Math.max(0, limit));
    return this.discover(query, limit).matches.map(({ food }) => food);
  }
}

// The repository replaces its catalog array when foods change. Share the prepared
// index with conversation for that snapshot and allow old snapshots to be collected.
const services = new WeakMap<readonly FoodVersion[], FoodDiscoveryService>();
export function getFoodDiscoveryService(foods: readonly FoodVersion[]): FoodDiscoveryService {
  let service = services.get(foods);
  if (!service) {
    service = new FoodDiscoveryService(foods);
    services.set(foods, service);
  }
  return service;
}

export { FoodDiscoveryService as FoodSearchIndex };
