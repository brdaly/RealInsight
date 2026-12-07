const patterns = {
  askingPrice: /(?:\$|USD\s*)\s*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]{2})?)(?![0-9,]|\.[0-9])/i,
  squareFeet: /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,5})\s*(?:sq\.?\s*ft\.?|square\s*feet)/i,
  daysOnMarket: /(?:days?\s+on\s+market|DOM)\s*[:\-]?\s*([0-9]{1,4})/i,
  beds: /([0-9]+(?:\.[05])?)\s*(?:bed(?:room)?s?|bd)\b/i,
  baths: /([0-9]+(?:\.[05])?)\s*(?:bath(?:room)?s?|ba)\b/i,
};

/**
 * Negation that GOVERNS the phrase immediately after it.
 *
 * A negator governs a match when it is the nearest one before it and nothing
 * between them changes what is being spoken about. Two earlier attempts each
 * failed in one direction, and both failures are inversions of the source:
 *
 *   scanning the whole clause   "No HOA | 3 beds | 2 baths" lost both facts,
 *                               because the "No" answers the HOA.
 *   anchoring on the match      "does not have 3 beds" reported beds: 3, and
 *                               "Status: not currently active" reported
 *                               "active", because one ordinary predicate or
 *                               adverb between the negator and the phrase was
 *                               enough to hide the negator.
 *
 * So the gap is judged rather than forbidden. It may carry a few words, but
 * not a boundary between items and not a coordinating conjunction, because
 * either one starts something new for the negator to no longer govern:
 *
 *   "No HOA and the home has 3 beds"   "and" opens a new predicate -> beds 3
 *   "no garage, 3 beds"                a comma separates items     -> beds 3
 *   "HOA: No\n3 beds"                  a line break ends the field  -> beds 3
 *   "HOA: no - 3 beds"                 a spaced dash separates      -> beds 3
 *   "does not have 3 beds"             a verb of having             -> null
 *   "Status: not-active"               an intra-word hyphen binds   -> unknown
 *   "Don't miss this charming 3 bed"   "miss" is not a verb of having -> beds 3
 *
 * The word limit is the backstop for prose that carries neither signal, and it
 * fails towards reporting nothing rather than towards reporting the opposite
 * of the source, which is the direction this repository fails in everywhere.
 */
const NEGATOR =
  /(?:^|[^\p{L}\p{N}])(?:no|nor|not|none|neither|never|cannot|without|excluding|lacks?|lacking|missing|\p{L}+n['\u2019]t)(?=[^\p{L}\p{N}]|$)/giu;

/** Starts something new, so a negator before it does not reach past it. */
const ITEM_BOUNDARY = /[|,;:.!?\r\n/•·]|[^\S\r\n][-\u2013\u2014]+[^\S\r\n]/u;

/** Joins a second predicate, which the negator does not carry into. */
const CONJUNCTION = /^(?:and|or|but|plus|with|also|while|though|although|however)$/iu;

/**
 * Words a negator carries across to reach the phrase it governs.
 *
 * Counting words was not enough. "Don't miss this charming 3 bed home" and
 * "Never lived in 3 bed home" put three words and two words respectively
 * between the negator and the fact, and both are affirmative: the negator
 * governs the reader or the occupancy, never the bedroom count. A short gap is
 * proximity, not scope.
 *
 * What the true cases share is the KIND of word in the gap: an auxiliary, a
 * determiner, an adverb, or a verb of having or including. "does not have",
 * "doesn't offer", "cannot hold", "not currently". A verb outside that set is
 * doing something else with the negation, so the fact after it stands.
 *
 * The list is deliberately generous for the verbs listing copy uses, because an
 * unrecognised one now reports the fact rather than suppressing it, and that is
 * the inversion direction. The rule it replaces failed the safer way but did so
 * on far commoner copy, which is the trade being made here.
 */
const LINKING = new Set([
  "a", "an", "the", "any", "all", "this", "that", "these", "those", "its", "their", "our", "my", "his", "her", "much", "many",
  "longer", "more", "currently", "presently", "actually", "really", "yet", "even", "quite", "truly", "ever", "still", "always", "necessarily", "technically", "officially",
  "be", "is", "are", "was", "were", "been", "being",
  "have", "has", "had", "having",
  "include", "includes", "included", "including",
  "offer", "offers", "offered", "offering",
  "contain", "contains", "contained", "containing",
  "feature", "features", "featured", "featuring",
  "provide", "provides", "provided", "providing",
  "come", "comes", "boast", "boasts", "possess", "possesses",
  "hold", "holds", "fit", "fits", "house", "houses",
  "accommodate", "accommodates", "sleep", "sleeps",
  "support", "supports", "allow", "allows", "permit", "permits",
  "show", "shows", "list", "lists", "advertise", "advertises", "mention", "mentions",
  "count", "counts", "get", "gets", "got",
  // Absence copy almost always puts an evidentiary word between the negator and
  // the thing denied -- "no known water damage", "no evidence of water damage",
  // "no reported issue", "no visible damage", "no attached garage". Without these
  // the gap failed the whitelist and the clause read as affirmative, which for a
  // risk phrase or a deal-breaker is the harmful inversion: the tool reported a
  // defect the listing was explicitly denying.
  "known", "reported", "visible", "apparent", "obvious", "documented", "recorded", "disclosed", "noted", "observed",
  "evidence", "history", "record", "records", "sign", "signs", "trace", "traces", "report", "reports",
  "permitted", "permissible", "legal", "attached", "detached", "deeded", "finished", "existing",
  "appear", "appears", "appeared", "seem", "seems", "seemed",
  // "no evidence OF damage", "does not appear TO have a garage".
  "of", "to",
]);

/**
 * Adverbs are open class, so they are recognised by shape rather than listed.
 * Case-insensitive because listing copy is often set in capitals, and the same
 * sentence must not read one way in "comfortably" and another in "COMFORTABLY".
 *
 * The shape is not the part of speech, though: plenty of adjectives end in -ly,
 * and in "not a costly 3 bed home" the negation governs the price, not the
 * bedroom count. The ones a listing is likely to use are named below, because
 * nothing about the spelling separates them.
 */
const ADVERB = /^\p{L}+ly$/iu;

/** Ends in -ly and is an adjective, so a negator before it governs it. */
const ADJECTIVE_IN_LY = new Set([
  "costly", "lovely", "friendly", "homely", "early", "timely", "lively", "orderly",
  "elderly", "stately", "leisurely", "worldly", "shapely", "unsightly", "unruly",
  "chilly", "hilly", "curly", "ugly", "silly", "holy", "jolly", "bubbly", "crumbly",
  "deadly", "comely", "neighbourly", "neighborly", "motherly", "scholarly",
]);

/**
 * "not only X, but also Y" states X and then exceeds it, so the negator does
 * not withhold the number after it.
 *
 * Scoped to that collocation rather than to the word. "only" reaches a fact
 * perfectly well after a different negator — "the home never had only 3 beds"
 * denies the three — so excluding it everywhere turned one idiom into a rule
 * that suppressed real negations.
 */
const ADDITIVE_NEGATOR = /^(?:not|\p{L}+n['\u2019]?t)$/iu;

/**
 * Second bound on the gap, independent of what the words are.
 *
 * Four, not three, because every gap word must already be a function word, an
 * evidentiary word or an adverb, and the commonest hedged denial spends four of
 * them: "does not appear to have a garage".
 */
const MAX_INTERVENING_WORDS = 4;

/**
 * A number in the gap is not something the negator fails to carry across.
 *
 * `isNegated` is called at different offsets by its two callers. Extraction
 * anchors on the digit, so the digit is never in the gap; scoring anchors on the
 * start of the user's phrase, so it is. The gap tokeniser keeps "2" as a word and
 * no numeral is in LINKING, so "does not have 2 baths" read as negated for the
 * extracted fact and affirmative for the must-have of the same name -- the two
 * modules reaching opposite conclusions about one sentence.
 */
const NUMBER_IN_GAP = /[0-9](?:[0-9.,]*[0-9])?/gu;

/**
 * A single word fenced by a matched pair of commas is an interjection inside one
 * predicate, not a new item: "is not, however, tenant occupied". Only a matched
 * pair is removed, so the list copy the comma rule exists for is untouched --
 * "no garage, 3 beds" has one comma and keeps its boundary.
 */
const PARENTHETICAL = /,\s*\p{L}+(?:\s+\p{L}+)?\s*,/gu;

/** How far back to look for a governing negator. */
const NEGATION_WINDOW = 80;

/**
 * Whether the text immediately before a match negates it.
 *
 * "no 3 beds", "does not have 3 beds" and "Status: not currently active"
 * negate. "no garage, 3 beds" and "No HOA | 3 beds" do not, because the
 * negator governs something else.
 *
 * @param {string} text full source text
 * @param {number} charStart index the match begins at
 * @returns {boolean}
 */
export function isNegated(text, charStart) {
  const from = Math.max(0, charStart - NEGATION_WINDOW);
  const before = text.slice(from, charStart);

  // The nearest negator is the only one that can govern the match: anything
  // earlier is separated from it by the nearer one's own phrase.
  let negatorEnd = -1;
  let negator = "";
  NEGATOR.lastIndex = 0;
  for (let match = NEGATOR.exec(before); match !== null; match = NEGATOR.exec(before)) {
    negatorEnd = match.index + match[0].length;
    negator = match[0].replace(/^[^\p{L}\p{N}]+/u, "");
    if (NEGATOR.lastIndex === match.index) NEGATOR.lastIndex += 1;
  }
  if (negatorEnd < 0) return false;

  // Numbers are folded out before the boundary test, not merely skipped as
  // words: "does not include 1,610 sq ft" carries a thousands separator, and
  // ITEM_BOUNDARY would read that comma as the start of a new item.
  const gap = before.slice(negatorEnd).replace(PARENTHETICAL, " ").replace(NUMBER_IN_GAP, " ");
  if (ITEM_BOUNDARY.test(gap)) return false;

  const words = gap.split(/[^\p{L}\p{N}'\u2019]+/u).filter(Boolean);
  if (words.length > MAX_INTERVENING_WORDS) return false;
  if (words.some((word) => CONJUNCTION.test(word))) return false;
  if (words.length === 1 && words[0].toLowerCase() === "only" && ADDITIVE_NEGATOR.test(negator)) return false;

  return words.every((word) => {
    const lower = word.toLowerCase();
    return !ADJECTIVE_IN_LY.has(lower) && (LINKING.has(lower) || ADVERB.test(lower));
  });
}

/**
 * First non-negated match for a pattern, or nothing.
 *
 * Later occurrences are considered when an earlier one is negated, so
 * "no 3 beds in the annexe; the house has 4 beds" reports 4.
 *
 * @param {string} text
 * @param {RegExp} pattern
 * @returns {RegExpExecArray | null}
 */
function firstAffirmativeMatch(text, pattern) {
  const scanner = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  let match;
  while ((match = scanner.exec(text)) !== null) {
    if (match.index == null) break;
    if (!isNegated(text, match.index)) return match;
    if (scanner.lastIndex === match.index) scanner.lastIndex += 1;
  }
  return null;
}

function numericMatch(text, pattern) {
  const match = firstAffirmativeMatch(text, pattern);
  if (!match?.[1] || match.index == null) return { value: null, match: null };
  const value = Number(String(match[1]).replaceAll(",", ""));
  if (!Number.isFinite(value)) return { value: null, match: null };
  return {
    value,
    match: {
      quote: match[0],
      charStart: match.index,
      charEnd: match.index + match[0].length,
    },
  };
}

/**
 * Prefer an explicitly labelled asking price. With several otherwise plausible
 * amounts, keep an evidence gap rather than choosing taxes, a comparable sale,
 * or an earlier price simply because it occurs first. Matching stays verbatim.
 */
/**
 * `lib/evaluation-guard.ts` refuses a `maxBudget` below this, so the system
 * already holds that nothing cheaper is a house. An unlabelled four-figure amount
 * in listing prose is a credit, a deposit or a fee: "$500 appliance credit",
 * "Monthly dues of $95", "contribute $7,500 toward closing costs". Each of those
 * was being emitted as a confirmed asking price, scoring the listing as within
 * budget and suppressing the unconfirmed-price warning.
 */
const MIN_UNLABELLED_PRICE = 10_000;

/**
 * Two surviving amounts closer than this are rival prices, not a price and a fee.
 * Taxes run one to two per cent of a price and dues a tenth of one, so they are
 * an order of magnitude away; a second parcel's price is within a quarter.
 */
const RIVAL_PRICE_RATIO = 4;

/** A two-digit decimal that belongs to a following unit, not to the price. */
const UNIT_AFTER_DECIMAL = /^\s*(?:acres?|miles?|mi|km|ha|%)\b/i;

function askingPriceMatch(text) {
  const candidates = [];
  const scanner = new RegExp(patterns.askingPrice.source, "gi");
  for (const match of text.matchAll(scanner)) {
    const start = match.index;
    if (isNegated(text, start)) continue;

    const before = text.slice(Math.max(0, start - 100), start).split(/[.!?;|\r\n]/).at(-1);
    const after = text.slice(start + match[0].length, start + match[0].length + 60);

    // Abbreviations need their own parser; never turn "$1.2 million" into $1.
    // Longest form first: a bare `m` matches the first M of "MM" and then fails
    // its own word boundary, which let "$1.25MM" through as an asking price of
    // 1.25 -- six orders of magnitude out, and always far under budget.
    if (/^\s*(?:million|thousand|billion|mm|mn|mil|bn|m|k|b)\b/i.test(after)) continue;

    // The cents group is greedy and the trailing guard is satisfied once two
    // digits are consumed, so a sentence-final price followed by a two-digit
    // quantity absorbed it: "$1,195,000.95 acre corner lot" published a span
    // straddling the price and the lot size while claiming confidence "exact".
    let quote = match[0];
    let digits = match[1];
    if (/\.[0-9]{2}$/.test(digits) && UNIT_AFTER_DECIMAL.test(after)) {
      digits = digits.slice(0, -3);
      quote = quote.slice(0, -3);
    }

    const value = Number(digits.replaceAll(",", ""));
    if (!Number.isFinite(value) || value < 1 || value > 50_000_000) continue;

    const labelled = /(?:asking(?:\s+price)?|list(?:ing)?\s+price|price|offered\s+at|priced\s+at|listed\s+(?:at|for)|reduced\s+to|now(?:\s+asking)?)[\s:–—-]*$/i.test(before);

    // Copy that marks a price as former. The strong markers say so outright. A
    // bare past copula does not: "The home was offered at $825,000" is ordinary
    // listing prose for a current price, and treating it as historical dropped
    // the real figure and left a $7,500 credit as the only candidate -- an
    // $825,000 house reported as a confirmed, in-budget tour candidate against a
    // $450,000 maximum. So `was` counts only where it directly governs a price
    // verb, and an explicit label still outranks it.
    const historicalStrong = /\b(?:original(?:ly)?|previous(?:ly)?|prior|formerly|reduced\s+from|used\s+to\s+(?:be|list))\b[^$]{0,45}$/i.test(before);
    const historicalWeak = /\b(?:was|were)\s+(?:(?:re)?listed|offered|priced|asking|marked|sold|reduced)?\s*(?:at|for|to|down\s+to)?\s*$/i.test(before);

    const otherCost = /\b(?:tax(?:es)?|hoa(?:\s+(?:fees?|dues))?|rent|insurance|down\s+payment|closing\s+costs?|repairs?|renovations?|comps?|comparable(?:\s+sales?)?)\b[^$]{0,35}$/i.test(before)
      || /^\s*(?:(?:a|per)\s+(?:month|year)|(?:in\s+)?(?:annual\s+)?taxes\b|(?:in\s+)?(?:hoa|rent|insurance)\b)/i.test(after);

    if (historicalStrong || ((historicalWeak || otherCost) && !labelled)) continue;
    if (!labelled && value < MIN_UNLABELLED_PRICE) continue;

    candidates.push({
      value,
      labelled,
      match: { quote, charStart: start, charEnd: start + quote.length },
    });
  }

  const labelledCandidates = candidates.filter((candidate) => candidate.labelled);
  // A label separates a price from a tax or a comp, which sit an order of
  // magnitude away. It must not discard a second, equally plausible price:
  // "Asking price $350,000 or $450,000 depending on the parcel" offers two, and
  // the first is not the answer merely for carrying the label.
  const rivals = candidates.filter(
    (candidate) =>
      !candidate.labelled
      && labelledCandidates.some(
        (other) => Math.max(candidate.value, other.value) / Math.min(candidate.value, other.value) < RIVAL_PRICE_RATIO,
      ),
  );
  const eligible = labelledCandidates.length > 0 && rivals.length === 0 ? labelledCandidates : candidates;
  return new Set(eligible.map((candidate) => candidate.value)).size === 1
    ? { value: eligible[0].value, match: eligible[0].match }
    : { value: null, match: null };
}

function statusMatch(text) {
  const candidates = [
    { value: "pending", pattern: /(?:status\s*:\s*)?(pending|under contract|contingent)\b/i },
    { value: "sold", pattern: /(?:status\s*:\s*)?(sold|closed)\b/i },
    { value: "active", pattern: /(?:status\s*:\s*)?(active|for sale|new listing)\b/i },
  ];
  for (const candidate of candidates) {
    const match = firstAffirmativeMatch(text, candidate.pattern);
    if (match?.index != null) {
      return {
        value: candidate.value,
        match: { quote: match[0], charStart: match.index, charEnd: match.index + match[0].length },
      };
    }
  }
  return { value: "unknown", match: null };
}

export function extractListingWithEvidence(rawText) {
  // Matched verbatim. `\s` in these patterns already matches U+00A0, so
  // normalising it away only made the recorded quote differ from the source
  // text it claims to be an exact span of.
  const text = String(rawText ?? "");
  const askingPrice = askingPriceMatch(text);
  const beds = numericMatch(text, patterns.beds);
  const baths = numericMatch(text, patterns.baths);
  const squareFeet = numericMatch(text, patterns.squareFeet);
  const daysOnMarket = numericMatch(text, patterns.daysOnMarket);
  const status = statusMatch(text);
  return {
    facts: {
      askingPrice: askingPrice.value,
      beds: beds.value,
      baths: baths.value,
      squareFeet: squareFeet.value,
      daysOnMarket: daysOnMarket.value,
      status: status.value,
    },
    matches: {
      askingPrice: askingPrice.match,
      beds: beds.match,
      baths: baths.match,
      squareFeet: squareFeet.match,
      daysOnMarket: daysOnMarket.match,
      status: status.match,
    },
  };
}

export function extractListing(rawText) {
  return extractListingWithEvidence(rawText).facts;
}
