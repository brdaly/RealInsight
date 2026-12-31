import assert from "node:assert/strict";
import test from "node:test";
import { buildEvidenceLedger, addVisitorConfirmations } from "../lib/evidence-ledger.mjs";
import { extractListing, extractListingWithEvidence } from "../lib/extractor.mjs";

const listing = `Synthetic example
$382,000 | 3 beds | 2 baths | 1,610 sq ft
Status: Active
Days on market: 41`;

test("extraction preserves exact quotes and character spans", () => {
  const extraction = extractListingWithEvidence(listing);
  assert.deepEqual(extraction.facts, {
    askingPrice: 382000,
    beds: 3,
    baths: 2,
    squareFeet: 1610,
    daysOnMarket: 41,
    status: "active",
  });
  for (const match of Object.values(extraction.matches)) {
    assert.ok(match);
    assert.equal(listing.slice(match.charStart, match.charEnd), match.quote);
  }
});

test("unknown facts become explicit evidence gaps", () => {
  const extraction = extractListingWithEvidence("A long fictional description with no structured price, status, bedroom, bathroom, size, or market-time facts.");
  const ledger = buildEvidenceLedger(extraction);
  assert.equal(ledger.length, 6);
  assert.ok(ledger.every((entry) => entry.status === "unknown"));
  assert.ok(ledger.every((entry) => entry.quote === null));
});

test("visitor corrections create separate confirmation evidence", () => {
  const extraction = extractListingWithEvidence(listing);
  const confirmed = { ...extraction.facts, askingPrice: 375000 };
  const ledger = addVisitorConfirmations(buildEvidenceLedger(extraction), extraction.facts, confirmed);
  const correction = ledger.find((entry) => entry.id === "confirm:askingPrice:0");
  assert.match(correction.claim, /Visitor corrected/);
  assert.match(correction.claim, /\$375,000/);
  assert.equal(correction.source, "visitor_confirmation");
});

// ---------------------------------------------------------------------------
// Negated facts. Listing copy says what a property lacks as readily as what it
// has, and the unqualified patterns previously read the negation as the fact:
// "no 3 beds" extracted beds 3, and "Status: Not active" extracted status
// "active" — the opposite of the source, shown to the visitor as drawn from it.
// ---------------------------------------------------------------------------

const FILLER = " Additional descriptive filler text so the listing clears the length checks.";

test("a negated number is not extracted as a fact", () => {
  const { facts, matches } = extractListingWithEvidence(`Charming home with no 3 beds.${FILLER}`);

  assert.equal(facts.beds, null);
  assert.equal(matches.beds, null);
});

test("a negated status is unknown rather than its own opposite", () => {
  const { facts } = extractListingWithEvidence(`Status: Not active.${FILLER}`);

  assert.equal(facts.status, "unknown");
});

test("a negation does not reach across a clause boundary", () => {
  const { facts } = extractListingWithEvidence(`There is no garage, 3 beds and 2 baths.${FILLER}`);

  assert.equal(facts.beds, 3, "the beds are in a different clause from the negation");
  assert.equal(facts.baths, 2);
});

test("a later affirmative mention is used when the first is negated", () => {
  const { facts, matches } = extractListingWithEvidence(
    `There are no 3 beds in the annexe; the main house has 4 beds.${FILLER}`,
  );

  assert.equal(facts.beds, 4);
  assert.match(matches.beds.quote, /4\s*beds/);
});

test("an ordinary listing is unaffected", () => {
  const { facts } = extractListingWithEvidence(`Lovely 3 beds 2 baths home, Status: Active.${FILLER}`);

  assert.deepEqual(
    { beds: facts.beds, baths: facts.baths, status: facts.status },
    { beds: 3, baths: 2, status: "active" },
  );
});

test("a non-breaking space is quoted verbatim, not normalised away", () => {
  // The extractor used to replace U+00A0 with a space before matching while the
  // submitted text kept it, so an "exact source span" quote was not exact.
  const source = `Spacious place with 3 beds throughout.${FILLER}`;

  const { facts, matches } = extractListingWithEvidence(source);

  assert.equal(facts.beds, 3, "U+00A0 is matched by \\s, so the fact is still found");
  assert.ok(matches.beds.quote.includes(" "), "the quote keeps the original character");
  assert.equal(
    source.slice(matches.beds.charStart, matches.beds.charEnd),
    matches.beds.quote,
    "the quote is the exact slice its span names",
  );
});

// ---------------------------------------------------------------------------
// Negation has to govern the phrase it negates, not merely appear before it.
//
// The first version of this guard scanned the whole clause for a negator
// anywhere in it. That inverted its own purpose on the commonest listing idiom
// there is: in "No HOA | 3 beds | 2 baths" the "No" governs the HOA, and
// treating it as governing the rest of the line discarded two facts the text
// plainly supports. Losing real facts is the worse failure, because listings
// say "No HOA" far more often than they say "no 3 beds".
// ---------------------------------------------------------------------------

test("a negator governing a different subject does not suppress later facts", () => {
  const { facts } = extractListingWithEvidence(`No HOA | 3 beds | 2 baths${FILLER}`);

  assert.equal(facts.beds, 3);
  assert.equal(facts.baths, 2);
});

test("a negator joined by a conjunction does not reach the second clause", () => {
  const { facts } = extractListingWithEvidence(`No HOA and the home has 3 beds.${FILLER}`);

  assert.equal(facts.beds, 3);
});

test("a hyphenated negator still negates", () => {
  // "-" is a separator inside a word, not a clause boundary. Treating it as a
  // boundary let "not-active" through as status "active", the exact inversion
  // this guard exists to prevent.
  assert.equal(extractListingWithEvidence(`Status: not-active.${FILLER}`).facts.status, "unknown");
  assert.equal(extractListingWithEvidence(`Status: no-longer active.${FILLER}`).facts.status, "unknown");
});

test("a negator separated from the match by a modifier still negates", () => {
  assert.equal(extractListingWithEvidence(`Home without 3 beds listed.${FILLER}`).facts.beds, null);
  assert.equal(extractListingWithEvidence(`There are no more 3 beds here.${FILLER}`).facts.beds, null);
});

test("a contraction negator is recognised", () => {
  assert.equal(extractListingWithEvidence(`Status: isn't active right now.${FILLER}`).facts.status, "unknown");
});

// ---------------------------------------------------------------------------
// The gap between a negator and the fact it governs is horizontal space, or a
// single hyphen with nothing around it.
//
// Allowing any whitespace let a negator at the end of a line govern the first
// fact on the next one, which is the same silent fact loss as the pipe case and
// lands on the commonest layout in listing copy: a spec sheet with one field
// per line. "HOA: No" answers the HOA, not the bedroom count below it.
// ---------------------------------------------------------------------------

test("a negator ending a line does not govern the next line", () => {
  const { facts } = extractListingWithEvidence(`HOA: No\n3 beds | 2 baths${FILLER}`);

  assert.equal(facts.beds, 3);
  assert.equal(facts.baths, 2);
});

test("a spec-sheet no does not suppress the field beneath it", () => {
  assert.equal(extractListingWithEvidence(`Pets allowed: No\n3 beds${FILLER}`).facts.beds, 3);
  assert.equal(extractListingWithEvidence(`Garage: No\nStatus: Active${FILLER}`).facts.status, "active");
  assert.equal(extractListingWithEvidence(`Waterfront: No\n1,610 sq ft${FILLER}`).facts.squareFeet, 1610);
  assert.equal(extractListingWithEvidence(`Rented: Never\n4 beds${FILLER}`).facts.beds, 4);
});

test("a spaced hyphen separates items rather than binding the negator", () => {
  // Only an intra-word hyphen binds, which is what lets "not-active" negate
  // while "no - 3 beds" keeps the bedrooms.
  const { facts } = extractListingWithEvidence(`HOA: no - 3 beds - 2 baths${FILLER}`);

  assert.equal(facts.beds, 3);
  assert.equal(facts.baths, 2);
});

test("an ordinary hyphenated adjective is not read as a negator", () => {
  const { facts } = extractListingWithEvidence(`Mid-century 3 beds 2 baths, Status: Active.${FILLER}`);

  assert.equal(facts.beds, 3);
  assert.equal(facts.status, "active");
});

// A negator reaches across an ordinary predicate or adverb, which anchoring the
// pattern on the match did not allow. "does not have 3 beds" reported beds: 3
// and "Status: not currently active" reported "active" — the same inversion the
// guard exists to prevent, on phrasing at least as common as the spec-sheet
// layout the anchoring was introduced for.
test("a negator reaches across an intervening predicate", () => {
  assert.equal(extractListingWithEvidence(`This home does not have 3 beds.${FILLER}`).facts.beds, null);
  assert.equal(extractListingWithEvidence(`The listing does not include 1,610 sq ft${FILLER}`).facts.squareFeet, null);
  assert.equal(extractListingWithEvidence(`It doesn't offer 2 baths${FILLER}`).facts.baths, null);
});

test("a negator reaches across an intervening adverb", () => {
  assert.equal(extractListingWithEvidence(`Status: not currently active${FILLER}`).facts.status, "unknown");
  assert.equal(extractListingWithEvidence(`Status: no longer actively for sale${FILLER}`).facts.status, "unknown");
});

test("cannot is a negator", () => {
  assert.equal(extractListingWithEvidence(`The annexe cannot hold 3 beds${FILLER}`).facts.beds, null);
});

test("a negator does not reach across more than a few words", () => {
  // The backstop for prose carrying neither a boundary nor a conjunction. It
  // fails towards reporting nothing, never towards reporting the opposite.
  const { facts } = extractListingWithEvidence(
    `No HOA here as the previous owners finally settled it 3 beds${FILLER}`,
  );

  assert.equal(facts.beds, 3);
});

test("the nearest negator governs, not the first one in the window", () => {
  // "never" governs the garage; the phrase before the beds is affirmative.
  const { facts } = extractListingWithEvidence(`Never a garage, but the house has 3 beds${FILLER}`);

  assert.equal(facts.beds, 3);
});

// A short gap is proximity, not grammatical scope. Counting words alone
// suppressed the commonest affirmative idiom in listing copy: "Don't miss" puts
// a negator three words from the fact while governing the reader, not the house.
test("an affirmative idiom that opens with a negator keeps its facts", () => {
  assert.equal(extractListingWithEvidence(`Don't miss this charming 3 bed home${FILLER}`).facts.beds, 3);
  assert.equal(extractListingWithEvidence(`Do not miss 3 beds${FILLER}`).facts.beds, 3);
});

test("a negator governing occupancy does not suppress the bedroom count", () => {
  assert.equal(extractListingWithEvidence(`Never lived in 3 bed home${FILLER}`).facts.beds, 3);
});

test("the gap is judged by the kind of word, not only its length", () => {
  // Same two-word gap, opposite readings: a verb of having carries the
  // negation, an unrelated verb does not.
  assert.equal(extractListingWithEvidence(`It does not currently have 3 beds${FILLER}`).facts.beds, null);
  assert.equal(extractListingWithEvidence(`Don't overlook the charming 3 bed home${FILLER}`).facts.beds, 3);
});

test("an adverb between the negator and the status still negates", () => {
  assert.equal(extractListingWithEvidence(`Status: no longer actively for sale${FILLER}`).facts.status, "unknown");
});

// The list of verbs that carry a negation onto a following fact has to cover the
// ones listing copy actually uses for capacity. An unrecognised one reports the
// fact instead of suppressing it, which is the inversion direction.
test("a verb of capacity carries the negation", () => {
  assert.equal(extractListingWithEvidence(`This room cannot fit 3 beds${FILLER}`).facts.beds, null);
  assert.equal(extractListingWithEvidence(`The annexe does not house 3 beds${FILLER}`).facts.beds, null);
  assert.equal(extractListingWithEvidence(`The floor will not support 2 baths${FILLER}`).facts.baths, null);
});

test("copy set in capitals reads the same as copy in lower case", () => {
  assert.equal(
    extractListingWithEvidence(`THIS ROOM CANNOT COMFORTABLY ACCOMMODATE 3 BEDS${FILLER}`).facts.beds,
    extractListingWithEvidence(`This room cannot comfortably accommodate 3 beds${FILLER}`).facts.beds,
  );
  assert.equal(extractListingWithEvidence(`THIS ROOM CANNOT COMFORTABLY ACCOMMODATE 3 BEDS${FILLER}`).facts.beds, null);
  assert.equal(extractListingWithEvidence(`NO HOA | 3 BEDS | 2 BATHS${FILLER}`).facts.beds, 3);
});

test("not only, but also states the fact rather than denying it", () => {
  // "only" is shaped like an adverb the negator reaches across, and the idiom
  // it belongs to exceeds the number rather than withholding it.
  assert.equal(extractListingWithEvidence(`Not only 3 beds, but also a studio${FILLER}`).facts.beds, 3);
});

// Round four on this guard. Each of the three below was introduced by the fix
// for the round before it, which is the argument in the module header for
// keeping the whole corpus in one place and running it in both directions.
test("an imperative is not a statement about capacity", () => {
  // "take" was added as a capacity verb and is far more often an imperative.
  assert.equal(extractListingWithEvidence(`Don't take this 3 bed home for granted${FILLER}`).facts.beds, 3);
});

test("an adjective ending in -ly is not an adverb the negator reaches across", () => {
  // The negation governs the price, not the bedroom count, in either case.
  assert.equal(extractListingWithEvidence(`This is not a costly 3 bed home${FILLER}`).facts.beds, 3);
  assert.equal(extractListingWithEvidence(`THIS IS NOT A COSTLY 3 BED HOME${FILLER}`).facts.beds, 3);
});

test("only still carries a negation that is not the additive idiom", () => {
  // Excluding "only" everywhere turned one idiom into a rule that suppressed
  // real negations: here the three is denied and the four is the fact.
  assert.equal(
    extractListingWithEvidence(`The home never had only 3 beds; it was built with 4 beds${FILLER}`).facts.beds,
    4,
  );
  assert.equal(extractListingWithEvidence(`Not only 3 beds, but also a studio${FILLER}`).facts.beds, 3);
});

test("a negated attributive phrase is still negated", () => {
  // The counterpart of the -ly case: here the negation governs the whole noun
  // phrase, and nothing in the gap says otherwise.
  assert.equal(extractListingWithEvidence(`The property is not a 3 bed home${FILLER}`).facts.beds, null);
});

test("a seven-figure price with one leading digit is read, not skipped", () => {
  // The pattern required two digits before the first comma group, so every
  // price from $1,000,000 to $9,999,999 extracted as null while
  // lib/evaluation-guard.ts advertised support up to $50,000,000.
  for (const [text, expected] of [
    ["Offered at $1,250,000. Lovely home.", 1250000],
    ["Offered at $2,400,000.", 2400000],
    ["USD 1,150,000 for this home.", 1150000],
    ["Offered at $9,999,999.", 9999999],
    ["Offered at $10,250,000.", 10250000],
    ["Classic home at $382,000.", 382000],
  ]) {
    assert.equal(extractListing(text).askingPrice, expected, text);
  }
});

test("the asking price is not taken from a smaller figure elsewhere in the text", () => {
  // Worse than returning null: skipping the real price let a later dollar
  // amount match instead, and the evidence span then pointed at it. With a
  // $900,000 budget the first case scored as "within your stated maximum".
  const taxes = extractListingWithEvidence(
    "Asking price: $1,100,000. Annual taxes $12,500. 4 beds, 3 baths.",
  );
  assert.equal(taxes.facts.askingPrice, 1100000);
  assert.equal(taxes.matches.askingPrice.quote, "$1,100,000");

  const comps = extractListingWithEvidence(
    "Offered at $1,250,000. Recent comps sold for $985,000 nearby.",
  );
  assert.equal(comps.facts.askingPrice, 1250000);
  assert.equal(comps.matches.askingPrice.quote, "$1,250,000");
});

test("asking-price labels disambiguate taxes, comparable sales and earlier prices", () => {
  for (const source of [
    "Annual taxes $12,500. Asking price: $1,100,000.",
    "Annual taxes $12,500; $1,100,000 | 4 beds, 3 baths.",
    "Recent comps sold for $985,000. Offered at $1,100,000.",
    "Original asking price $1,250,000; reduced to $1,100,000.",
  ]) {
    const extraction = extractListingWithEvidence(source);
    assert.equal(extraction.facts.askingPrice, 1100000, source);
    const match = extraction.matches.askingPrice;
    assert.equal(match.quote, "$1,100,000");
    assert.equal(source.slice(match.charStart, match.charEnd), match.quote);
  }
});

test("competing amounts and unrelated costs leave an asking-price evidence gap", () => {
  for (const source of [
    "$350,000 or $450,000 depending on the parcel included.",
    "Asking price $350,000. Listing price $450,000.",
    "Annual taxes $12,500. HOA fees $1,200 per year.",
    "Recent comparable sale $985,000. No current price is supplied.",
    "Originally offered at $400,000. Contact the agent for the current price.",
    "$1.2 million for this home.",
    "Asking price $50,000,001.",
  ]) {
    const extraction = extractListingWithEvidence(source);
    assert.equal(extraction.facts.askingPrice, null, source);
    assert.equal(extraction.matches.askingPrice, null, source);
    assert.equal(buildEvidenceLedger(extraction).find((entry) => entry.field === "askingPrice").status, "unknown");
  }
});

test("prices retain the supported range and currency cents without partial matches", () => {
  for (const [source, expected] of [
    ["Asking price $10,000.", 10000],
    ["Asking price $50,000,000.", 50000000],
    ["Asking price USD 1100000.", 1100000],
    ["Asking price $382,000.50.", 382000.50],
  ]) {
    assert.equal(extractListing(source).askingPrice, expected, source);
  }
});

test("seller concessions, past offers and alternative parcel prices stay unconfirmed", () => {
  for (const source of [
    "A $15,000 appliance credit is included at closing.",
    "The seller is contributing $17,500 in credits.",
    "Seller credit of $20,000 available.",
    "Annual dues $12,000.",
    "The house was listed at $425,000 last year.",
    "Offered at $425,000 in 2024.",
    "Asking price $350,000 or $1,800,000 depending on parcel.",
    "Asking price $350,000 or $7,500 depending on parcel.",
    "Asking $385,000,00.",
  ]) {
    const result = extractListingWithEvidence(source);
    assert.equal(result.facts.askingPrice, null, source);
    assert.equal(result.matches.askingPrice, null, source);
  }
});

test("a price before a comma stays exact and distinct from a concession", () => {
  for (const source of [
    "Asking $385,000, 3 beds.",
    "Asking $385,000 with a $25,000 seller credit.",
    "Seller credit of $25,000. Asking $385,000.",
  ]) {
    const { facts, matches } = extractListingWithEvidence(source);
    assert.equal(facts.askingPrice, 385000, source);
    assert.equal(matches.askingPrice.quote, "$385,000");
    assert.equal(source.slice(matches.askingPrice.charStart, matches.askingPrice.charEnd), "$385,000");
  }
  assert.equal(extractListing("Asking price $7,500.").askingPrice, 7500);
  assert.equal(extractListing("No, garage, 3 beds.").beds, 3);
});
