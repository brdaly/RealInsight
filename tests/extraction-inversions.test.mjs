import assert from "node:assert/strict";
import test from "node:test";
import { extractListing, extractListingWithEvidence, isNegated } from "../lib/extractor.mjs";
import { findSupportedPhrase } from "../lib/scoring.mjs";

const price = (text) => extractListingWithEvidence(text).facts.askingPrice;
const quote = (text) => extractListingWithEvidence(text).matches.askingPrice?.quote ?? null;

// Each case below was a live inversion: the tool stated something the listing
// did not say. They are grouped by which direction the inversion ran, because
// the two need opposite fixes and conflating them is what produced them.

test("an incidental amount never stands in for the asking price", () => {
  // The worst case: a bare past copula marked $825,000 historical, dropping it,
  // and the $7,500 credit became the only candidate. An $825,000 house was then
  // reported as a confirmed tour candidate against a $450,000 budget.
  assert.equal(
    price("Charming 3 bed, 2 bath brick ranch with 1,610 sq ft of living space.\nStatus: Active\nDays on market: 41\nThe home was offered at $825,000 and the seller is contributing $7,500 in credits."),
    825000,
  );
  assert.equal(price("Charming bungalow with great light. A $500 appliance credit is included at closing."), null);
  assert.equal(price("Monthly dues of $95 cover water and trash for this bright 3 bed 2 bath home."), null);
  assert.equal(price("Seller will contribute $7,500 toward buyer closing costs on this 4 bed home."), null);
  assert.equal(price("Open house Saturday; bring a $5 donation for the neighborhood food bank."), null);
});

test("an ordinary past tense elsewhere in the sentence does not discard the price", () => {
  assert.equal(price("The roof was replaced in 2019 and the home is offered at $815,000 today."), 815000);
  assert.equal(price("The kitchen was remodeled and it is listed at $740,000 right now."), 740000);
});

test("copy that marks a price as former still withholds it", () => {
  assert.equal(price("Originally $900,000, now asking $825,000."), 825000);
  assert.equal(price("Previously listed at $900,000. Asking price $825,000."), 825000);
  assert.equal(price("Reduced from $900,000. Asking price $825,000."), 825000);
  assert.equal(price("Originally $900,000."), null);
});

test("a magnitude abbreviation is never read as a bare number", () => {
  // A single-letter guard with a word boundary could not see the second M, so
  // $1.25MM became an asking price of 1.25 -- always far under any budget.
  for (const text of ["Priced at $1.25MM for this commercial-zoned duplex.", "Priced at $1.25 mil today.", "Priced at $1.25Mn today.", "Priced at $1.25M today.", "Priced at $825K today."]) {
    assert.equal(price(text), null, text);
  }
});

test("two rival prices leave an evidence gap even when one carries the label", () => {
  assert.equal(price("$350,000 or $450,000 depending on the parcel included."), null);
  assert.equal(price("Asking price $350,000 or $450,000 depending on the parcel included."), null);
  // A label still separates a price from a cost an order of magnitude away.
  assert.equal(price("Asking price $382,000. Taxes $4,200 per year."), 382000);
});

test("an exact span never straddles the price and the next quantity", () => {
  assert.equal(price("Offered at $1,195,000.95 acre corner lot with mature oaks."), 1195000);
  assert.equal(quote("Offered at $1,195,000.95 acre corner lot with mature oaks."), "$1,195,000");
  assert.equal(price("Asking price $382,000.50."), 382000.5, "genuine cents are still read");
});

test("a denial phrased as absence of evidence is not reported as the defect", () => {
  // These invert in the harmful direction: a risk the listing explicitly denies
  // was being reported as risk language found, forcing verify_first.
  for (const text of [
    "No known water damage in the 30 years the family owned it.",
    "There is no evidence of water damage anywhere in the basement.",
    "No reported water damage or foundation issue in the disclosures.",
    "No visible water damage was noted at the walk-through.",
  ]) {
    assert.equal(findSupportedPhrase(text, "water damage"), null, text);
  }
  assert.equal(findSupportedPhrase("No history of foundation issue at this address.", "foundation issue"), null);
  assert.equal(findSupportedPhrase("No attached garage; street parking only.", "garage"), null);
  assert.equal(findSupportedPhrase("Does not appear to have a garage.", "garage"), null);
});

test("an interjection fenced by commas does not end the negator's reach", () => {
  assert.equal(findSupportedPhrase("The home is not, however, tenant occupied and the two-car garage conveys.", "tenant occupied"), null);
  assert.equal(findSupportedPhrase("This home does not, however, have a garage.", "garage"), null);
  assert.equal(findSupportedPhrase("The property does not, unfortunately, include a garage.", "garage"), null);
  // A single comma still separates list items, which is what the rule is for.
  assert.ok(findSupportedPhrase("No garage, 3 beds and 2 baths.", "beds"));
});

test("extraction and scoring agree about the same sentence", () => {
  // isNegated is called at different offsets by its two callers, so a digit
  // landed in scoring's gap and not extraction's. The fact read absent while the
  // must-have of the same name read supported, quoting the clause denying it.
  for (const [text, key, phrase] of [
    ["Brick home. $382,000 | Status: Active | Days on market: 41 | 1,610 sq ft.\nThis home does not have 2 baths.", "baths", "baths"],
    ["Brick home. $382,000 | Status: Active | Days on market: 41 | 1,610 sq ft.\nThis home does not have 3 beds.", "beds", "beds"],
    ["Brick home. $382,000 | Status: Active | Days on market: 41.\nThe property does not include 1,610 sq ft of finished space.", "squareFeet", "sq ft"],
  ]) {
    const facts = extractListingWithEvidence(text).facts;
    assert.equal(facts[key], null, `${key} should read absent`);
    assert.equal(findSupportedPhrase(text, phrase), null, `${phrase} must not read supported while ${key} reads absent`);
  }
});

test("a hyphenated spelling still fires the buyer's own stop rule", () => {
  assert.ok(findSupportedPhrase("Cash-only sale, no financing contingencies accepted.", "cash only"));
  assert.ok(findSupportedPhrase("Property is tenant-occupied through next June.", "tenant occupied"));
  assert.ok(findSupportedPhrase("Sold strictly as-is with no repairs.", "as is"));
  assert.ok(findSupportedPhrase("Sold strictly as is with no repairs.", "as is"), "the unhyphenated spelling still matches");
  assert.ok(findSupportedPhrase("Cash only sale.", "cash-only"), "a hyphenated rule matches spaced copy");
});

test("the negation guard keeps the behaviour its own documentation claims", () => {
  // Regression cover for the cases the guard was built around, so widening the
  // gap vocabulary cannot quietly reintroduce the opposite failure.
  assert.equal(isNegated("no 3 beds", "no ".length), true);
  assert.equal(isNegated("does not have 3 beds", "does not have ".length), true);
  assert.equal(isNegated("Status: not currently active", "Status: not currently ".length), true);
  assert.equal(isNegated("no garage, 3 beds", "no garage, ".length), false);
  assert.equal(isNegated("No HOA | 3 beds", "No HOA | ".length), false);
  assert.equal(isNegated("No HOA and the home has 3 beds", "No HOA and the home has ".length), false);
  assert.equal(isNegated("Don't miss this charming 3 bed", "Don't miss this charming ".length), false);
});

test("a partitive quantifier states the set it ranges over", () => {
  // The harmful direction, and the reason this group exists. "Not all of the
  // water damage has been repaired" discloses water damage; read as a denial it
  // cleared the buyer's own deal-breaker and reported "no explicit condition
  // warning was found" on a listing that names one.
  assert.equal(
    isNegated("Not all of the water damage in the basement has been repaired.", "Not all of the ".length),
    false,
  );
  assert.equal(findSupportedPhrase("Not all of the water damage has been repaired.", "water damage")?.quote, "water damage");

  // The same construction over a count asserts the count.
  assert.equal(extractListing("None of the 3 bedrooms have carpet.").beds, 3);
  assert.equal(extractListing("Neither of the 2 baths has been updated.").baths, 2);
  assert.equal(extractListing("Not all of the 4 bedrooms are on the second floor.").beds, 4);
  assert.equal(extractListing("None of the 1,850 sq ft is below grade.").squareFeet, 1850);
});

test("a denial is still a denial without a quantifier after the negator", () => {
  // The partitive rule must not reach the absence-of-evidence wording it sits
  // beside: "of" there follows an evidentiary noun, not the negator.
  assert.equal(isNegated("There is no evidence of water damage here.", "There is no evidence of ".length), true);
  assert.equal(isNegated("There is no known water damage here.", "There is no known ".length), true);
  assert.equal(isNegated("The home does not appear to have a garage.", "The home does not appear to have a ".length), true);
  assert.equal(extractListing("There are no 3 beds here.").beds, null);
  assert.equal(findSupportedPhrase("No evidence of water damage.", "water damage"), null);
});

test("an additive idiom reaching past a determiner still states the fact", () => {
  // Every word of "to mention" is independently a linking word, so the gap
  // passed the word test and the negation landed on a fact being asserted.
  assert.equal(extractListing("Lovely home, not to mention the 3 bed layout.").beds, 3);
  assert.equal(extractListing("Not only 3 beds, but also a study.").beds, 3);
  // Scoped to the idiom: "only" after a different negator still denies.
  assert.equal(extractListing("The home never had only 3 beds.").beds, null);
});

test("fee simple is the tenure, not a charge against the price", () => {
  assert.equal(price("Beautiful oceanfront condo. $425,000 fee simple. Status: Active."), 425000);
  assert.equal(price("Offered at $425,000 fee simple."), 425000);
  assert.equal(price("$425,000 leasehold."), 425000);
  // The charges the same alternation exists for are still removed.
  assert.equal(price("HOA dues $450 per month."), null);
  assert.equal(price("Annual fees $3,600."), null);
  assert.equal(price("The seller is contributing $17,500 in credits."), null);
});
