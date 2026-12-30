import {
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseCategory,
  type ExpenseTransaction,
  type ExpenseTransactionType,
  type MerchantCategoryRule,
} from '../../../core/types/vault';

const CANADIAN_PROVINCES =
  '(?:ON|QC|BC|AB|MB|SK|NS|NB|NL|PE|YT|NT|NU|CA|CAN)';

/**
 * Strips common payment processor prefixes, store numbers, trailing dates,
 * and Canadian city/province suffixes to produce a stable lowercase key
 * for merchant rules, grouping, and deduplication.
 */
export function normalizeMerchantName(raw: string): string {
  let s = raw.trim().toLowerCase();
  if (!s) return '';

  // Remove common payment processor prefixes
  s = s.replace(
    /^(?:sq\s*\*|tst\s*\*|paypal\s*\*|pp\s*\*|sp\s+|ls\s+|dd\s*\*|ubr\s*\*|uber\s*\*|amzn\s*mktp\s*ca\*|amazon\.ca\*|google\s*\*|apple\.com\/bill\s*|aplpay\s+|pos\s+purchase\s+|visa\s+debit\s+|interac\s+purchase\s+|contactless\s+)/i,
    '',
  );

  // Strip trailing Canadian city/province + postal or country tokens
  s = s.replace(new RegExp(`\\s+${CANADIAN_PROVINCES}\\s*(?:ca|can)?$`, 'i'), '');
  s = s.replace(
    /\s+(?:toronto|vancouver|montreal|calgary|ottawa|edmonton|winnipeg|halifax|mississauga|markham|richmond|burnaby|waterloo|kitchener|london|victoria|quebec|brampton|oakville|burlington|north york|scarborough|etobicoke|surrey)\s*$/i,
    '',
  );

  // Remove store numbers like "#0412", "STORE 123", "NO. 45", long reference codes
  s = s.replace(/(?:#|no\.?\s*|store\s*)\d+[a-z0-9-]*/gi, ' ');
  s = s.replace(/\b\d{4,}\b/g, ' ');

  // Remove punctuation except apostrophes/ampersands, collapse spaces
  s = s.replace(/[^a-z0-9&'\s]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();

  return s;
}

/**
 * Produces a nicer title-cased merchant display string from a noisy bank descriptor.
 */
export function prettifyMerchantName(raw: string): string {
  const cleaned = normalizeMerchantName(raw);
  if (!cleaned) return raw.trim() || 'Unknown Merchant';
  return cleaned
    .split(' ')
    .map((word) => {
      if (word.length <= 2 && /^[a-z]+$/.test(word) && !['to', 'of', 'at', 'in', 'on'].includes(word)) {
        return word.toUpperCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

/**
 * Matches a transaction against user-learned MerchantCategoryRules.
 * Priority: exact normalized match first, then longest `contains` match.
 */
export function matchMerchantRule(
  rawDescription: string,
  merchant: string,
  rules: MerchantCategoryRule[],
): MerchantCategoryRule | null {
  if (rules.length === 0) return null;

  const normRaw = normalizeMerchantName(rawDescription);
  const normMerchant = normalizeMerchantName(merchant);
  const rawLower = rawDescription.trim().toLowerCase();
  const merchantLower = merchant.trim().toLowerCase();

  // 1. Exact matches first
  for (const rule of rules) {
    if (rule.matchType !== 'exact') continue;
    const p = rule.pattern.trim().toLowerCase();
    if (!p) continue;
    if (p === normMerchant || p === normRaw || p === merchantLower || p === rawLower) {
      return rule;
    }
  }

  // 2. Longest contains match
  let bestContains: MerchantCategoryRule | null = null;
  let bestLen = 0;

  for (const rule of rules) {
    if (rule.matchType !== 'contains') continue;
    const p = rule.pattern.trim().toLowerCase();
    if (!p || p.length < 2) continue;
    if (
      normMerchant.includes(p) ||
      normRaw.includes(p) ||
      merchantLower.includes(p) ||
      rawLower.includes(p)
    ) {
      if (p.length > bestLen) {
        bestLen = p.length;
        bestContains = rule;
      }
    }
  }

  return bestContains;
}

const NON_SPENDING_PATTERNS: RegExp[] = [
  /\bpayment\s*[-–]?\s*thank\s*you\b/i,
  /\bpaiement\s*[-–]?\s*merci\b/i,
  /\bautomatic\s+payment\b/i,
  /\bautopay\s+payment\b/i,
  /\bpre[-\s]?authorized\s+payment\s+credit\s+card\b/i,
  /\bcredit\s+card\s+payment\b/i,
  /\bpayment\s+received\b/i,
  /\btrsf\s+from\/de\s+acct\/cpt\b/i,
  /\b(?:trsf|transfer|virement|transfert)\s+(?:from|de|to|vers)\s+(?:acct|cpt|account|compte)\b/i,
  /\bbill\s+payment\b.*\b(visa|mastercard|amex|credit\s+card)\b/i,
  /\b(tfr[-\s]?(to|fr|from)|internal\s+transfer|account\s+transfer|transfer\s+(to|from)\s+(savings|chequing|checking|tfsa|rrsp|fhsa))\b/i,
  /\b(direct\s+deposit|payroll|salary|cra\s+(gst|hst|carbon|canada)|employment\s+insurance)\b/i,
  /\bopening\s+balance\b|\bprevious\s+balance\b|\bnew\s+balance\b|\bbalance\s+forward\b/i,
  /\b(wealthsimple|questrade|td\s+direct|ibkr)\s+(contribution|deposit|transfer)\b/i,
];

/**
 * Detects credit card payments, internal bank transfers, payroll, and summary rows
 * that should NOT be counted as consumer spending by default.
 */
export function isLikelyNonSpendingRow(description: string): boolean {
  const text = description.trim();
  if (!text) return false;
  return NON_SPENDING_PATTERNS.some((re) => re.test(text));
}

const KEYWORD_CATEGORY_RULES: Array<{ categoryId: string; keywords: RegExp }> = [
  {
    categoryId: 'cat_groceries',
    keywords:
      /\b(loblaws|no\s*frills|metro\b|sobeys|freshco|frescho|food\s*basics|farm\s*boy|t&t|t\s*&\s*t|safeway|save[\s-]*on[\s-]*foods|real\s*canadian\s*superstore|superstore|independent\s*grocer|zehrs|fortinos|provigo|maxi\b|iga\b|whole\s*foods|longos|costco\s*wholesale|bulk\s*barn|grocery|supermarket|market\s*fresh|h\s*mart|galleria\s*supermarket|foody\s*mart|nations\s*fresh|al\s*premium|seasons\s*foodmart)\b/i,
  },
  {
    categoryId: 'cat_dining',
    keywords:
      /\b(tim\s*hortons|starbucks|second\s*cup|balzac|mcdonald|wendy|burger\s*king|a&w|popeyes|subway|chipotle|osmow|mary\s*brown|swiss\s*chalet|harvey|kfc|taco\s*bell|domino|pizza|sushi|ramen|pho\b|thai|bistro|cafe|coffee|bakery|restaurant|pub\b|bar\s*&|grill|diner|uber\s*eats|ubereats|doordash|skip\s*the\s*dishes|skipthedishes|fantuan|hungrypanda|catering|keg\s*steakhouse|earls|cactus\s*club|joey\b|moxies|milestones)\b/i,
  },
  {
    categoryId: 'cat_housing',
    keywords:
      /\b(rent\b|mortgage|condo\s*fee|strata|property\s*tax|home\s*insurance|tenant\s*insurance|landlord|property\s*mgmt|property\s*management)\b/i,
  },
  {
    categoryId: 'cat_utilities',
    keywords:
      /\b(hydro\s*one|toronto\s*hydro|bc\s*hydro|hydro[\s-]*quebec|enbridge|fortisbc|rogers|bell\s*canada|bell\s*mobility|telus|fido\b|koodo|virgin\s*plus|freedom\s*mobile|public\s*mobile|primus\b|fizz\b|beanfield|teksavvy|oxio|shaw\b|cogeco|videotron|water\s*bill|electric\s*utility|internet\s*service)\b/i,
  },
  {
    categoryId: 'cat_transit',
    keywords:
      /\b(presto|ttc\b|go\s*transit|translink|stm\b|oc\s*transpo|up\s*express|via\s*rail|uber\s*trip|uber\b(?!\s*eats)|lyft|taxi|cab\b|shell\b|esso\b|petro[\s-]*canada|chevron|ultramar|pioneer\s*energy|mobil\b|costco\s*gas|canadian\s*tire\s*gas|circle\s*k|parking|impark|green\s*p|indigo\s*park|407\s*etr|auto\s*insurance|icbc|caa\b|car\s*wash|jiffy\s*lube|mr\s*lube)\b/i,
  },
  {
    categoryId: 'cat_subscriptions',
    keywords:
      /\b(netflix|spotify|disney\s*\+|disneyplus|apple\.com\/bill|apple\s*music|icloud|youtube\s*premium|amazon\s*prime|prime\s*video|crave\b|crunchyroll|audible|kindle|nytimes|globe\s*and\s*mail|cineclub|openai|chatgpt|anthropic|claude\.ai|github|dropbox|1password|google\s*one|microsoft\s*365|adobe|ovhcloud|digitalocean|cloudflare)\b/i,
  },
  {
    categoryId: 'cat_entertainment',
    keywords:
      /\b(cineplex|landmark\s*cinema|ticketmaster|stubhub|eventbrite|playstation|xbox|nintendo|steamgames|steampowered|bowling|arcade|concert|theatre|theater|museum|aquarium|wonderland|escape\s*room)\b/i,
  },
  {
    categoryId: 'cat_travel',
    keywords:
      /\b(air\s*canada|westjet|porter\s*air|flair\s*air|air\s*transat|united\s*air|delta\s*air|american\s*air|expedia|booking\.com|airbnb|vrbo|marriott|hilton|hyatt|fairmont|ihg|hotel|resort|hertz|avis|enterprise\s*rent|budget\s*rent|airport|lounge)\b/i,
  },
  {
    categoryId: 'cat_health',
    keywords:
      /\b(shoppers\s*drug|rexall|pharmaprix|jean\s*coutu|london\s*drugs|pharmacy|dental|dentist|optometr|clinic|medical|physio|chiropract|massage|therapy|goodlife|equinox|planet\s*fitness|ymca|altea|movati|f45|orangetheory|gym|fitness|hospital|lab\s*corp|lifelabs)\b/i,
  },
  {
    categoryId: 'cat_shopping',
    keywords:
      /\b(amazon|amzn|walmart|canadian\s*tire|home\s*depot|rona|ikea|best\s*buy|apple\s*store|indigo|chapters|winners|marshalls|homesense|dollarama|decathlon|dell\s*canada|uniqlo|zara|h&m|aritzia|lululemon|nike|adidas|sport\s*chek|mec\b|simons|hudson.?s\s*bay|the\s*bay|staples|memory\s*express|canada\s*computers|sephora|etsy|ebay|temu|aliexpress|target|muji|miniso)\b/i,
  },
  {
    categoryId: 'cat_education',
    keywords:
      /\b(university|college|tuition|coursera|udemy|oreilly|linkedin\s*learning|bookstore|pearson|exam\s*fee|coworking|wework)\b/i,
  },
  {
    categoryId: 'cat_gifts',
    keywords:
      /\b(charity|donation|red\s*cross|united\s*way|food\s*bank|gofundme|florist|flowers|hallmark|gift\s*shop)\b/i,
  },
  {
    categoryId: 'cat_fees',
    keywords:
      /\b(annual\s*(?:card\s*)?fee|monthly\s*fee|account\s*fee|service\s*charge|overdraft|nsf\s*fee|interest\s*charge|purchase\s*interest|cash\s*advance\s*fee|foreign\s*transaction\s*fee|late\s*fee|atm\s*fee)\b/i,
  },
];

/**
 * Deterministic Canadian merchant/keyword fallback classifier.
 * Only returns a categoryId that exists in the user's current categories list.
 */
export function classifyByKeywords(
  description: string,
  categories: ExpenseCategory[],
): { categoryId: string; matched: boolean } {
  const validIds = new Set(categories.map((c) => c.id));
  for (const entry of KEYWORD_CATEGORY_RULES) {
    if (validIds.has(entry.categoryId) && entry.keywords.test(description)) {
      return { categoryId: entry.categoryId, matched: true };
    }
  }
  return { categoryId: UNCATEGORIZED_CATEGORY_ID, matched: false };
}

/**
 * Fuzzy maps an institution-supplied CSV category string (e.g., "Food & Drink",
 * "Merchandise", "Automotive", "Restaurants") to a VaultLedger ExpenseCategory.
 */
const CSV_CATEGORY_SYNONYMS: Array<{ targetId: string; pattern: RegExp }> = [
  { targetId: 'cat_groceries', pattern: /\b(grocer|supermarket|food\s*market)\b/i },
  { targetId: 'cat_dining', pattern: /\b(dining|restaurant|food\s*&\s*drink|fast\s*food|coffee|cafe|bars?|takeout)\b/i },
  { targetId: 'cat_housing', pattern: /\b(housing|rent|mortgage|home\s*improvement|property)\b/i },
  { targetId: 'cat_utilities', pattern: /\b(utilit|telecom|phone|mobile|internet|cable|bills?\s*&\s*utilit)\b/i },
  { targetId: 'cat_transit', pattern: /\b(transit|transport|gas|fuel|auto|automotive|parking|commut|rideshare)\b/i },
  { targetId: 'cat_shopping', pattern: /\b(shopping|merchandise|retail|clothing|apparel|electronics|department\s*store|general\s*merchandise)\b/i },
  { targetId: 'cat_entertainment', pattern: /\b(entertain|movies?|cinema|concert|theatre|theater|gaming|events?)\b/i },
  { targetId: 'cat_subscriptions', pattern: /\b(subscription|streaming|media|digital|music|cloud)\b/i },
  { targetId: 'cat_travel', pattern: /\b(travel|airline|flight|hotel|lodging|vacation|car\s*rental)\b/i },
  { targetId: 'cat_health', pattern: /\b(health|medical|pharmacy|drugstore|fitness|gym|wellness|dental)\b/i },
  { targetId: 'cat_education', pattern: /\b(education|tuition|school|office|business\s*services|professional)\b/i },
  { targetId: 'cat_gifts', pattern: /\b(gift|donation|charit)\b/i },
  { targetId: 'cat_fees', pattern: /\b(fee|interest|bank\s*charge|finance\s*charge)\b/i },
];

export function mapExternalCategoryName(
  externalName: string | undefined,
  categories: ExpenseCategory[],
): string | null {
  if (!externalName) return null;
  const trimmed = externalName.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  // 1. Exact or substring match against user's category names
  for (const cat of categories) {
    if (cat.isArchived || cat.id === UNCATEGORIZED_CATEGORY_ID) continue;
    const catLower = cat.name.toLowerCase();
    if (catLower === lower || catLower.includes(lower) || lower.includes(catLower)) {
      return cat.id;
    }
  }

  // 2. Synonym map into existing default category IDs
  const validIds = new Set(categories.filter((c) => !c.isArchived).map((c) => c.id));
  for (const syn of CSV_CATEGORY_SYNONYMS) {
    if (validIds.has(syn.targetId) && syn.pattern.test(trimmed)) {
      return syn.targetId;
    }
  }

  return null;
}

export interface DuplicateCandidate {
  date: string;
  merchant: string;
  rawDescription: string;
  amount: number;
  type: ExpenseTransactionType;
  sourceLabel: string;
}

/**
 * Builds a normalized multiset duplicate key.
 * Matches date + normalized merchant + rounded cents + type + normalized source label.
 */
export function buildExpenseDuplicateKey(item: DuplicateCandidate): string {
  const normMerch =
    normalizeMerchantName(item.merchant) ||
    normalizeMerchantName(item.rawDescription) ||
    item.rawDescription.trim().toLowerCase();
  const cents = Math.round(Math.abs(item.amount) * 100);
  const source = item.sourceLabel.trim().toLowerCase();
  return `${item.date}|${normMerch}|${cents}|${item.type}|${source}`;
}

/**
 * Returns a boolean array indicating which candidates match existing vault transactions
 * using multiset counting (so 2 identical same-day coffees only flag 1 duplicate if 1 exists).
 */
export function flagMultisetDuplicates<T extends DuplicateCandidate>(
  candidates: T[],
  existingTransactions: ExpenseTransaction[],
): boolean[] {
  const remaining = new Map<string, number>();

  for (const tx of existingTransactions) {
    const key = buildExpenseDuplicateKey({
      date: tx.date,
      merchant: tx.merchant,
      rawDescription: tx.rawDescription,
      amount: tx.amount,
      type: tx.type,
      sourceLabel: tx.sourceLabel,
    });
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }

  return candidates.map((cand) => {
    const key = buildExpenseDuplicateKey(cand);
    const count = remaining.get(key) ?? 0;
    if (count > 0) {
      remaining.set(key, count - 1);
      return true;
    }
    return false;
  });
}
