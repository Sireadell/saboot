import assert from "node:assert/strict";
import { test } from "node:test";
import { coverMonths, daysBetween, monthsBetween, moratorium, parseDates, parseLengths, parseMoney, waitingEnded } from "../src/dates.ts";

test("reads Indian date styles, day first", () => {
  assert.deepEqual(parseDates("on 24.08.2010 and 05/04/2013, also 2-11-2010"), ["2010-08-24", "2013-04-05", "2010-11-02"]);
  for (const s of ["5 April 2013", "5th April, 2013", "April 5, 2013", "05-Apr-2013"]) assert.deepEqual(parseDates(s), ["2013-04-05"], s);
  assert.deepEqual(parseDates("31.02.2013, March 2010, policy 020100/48/12/20, clause 4.1.2, 2006-07"), []);
});
test("reads lengths of time and rupees", () => {
  assert.deepEqual(parseLengths("first two yrs, 48 months, thirty days, twenty-four months"), [{ n: 24, unit: "months" }, { n: 48, unit: "months" }, { n: 30, unit: "days" }, { n: 24, unit: "months" }]);
  assert.deepEqual(parseMoney("Rs.2,50,000/- and Rs 2 lakh, INR 750, clause 4.1"), [250000, 200000, 750]);
});
test("counts whole months and days", () => {
  assert.equal(monthsBetween("2010-02-15", "2011-08-18"), 18);
  assert.equal(monthsBetween("2010-02-15", "2012-02-14"), 23);
  assert.equal(monthsBetween("2013-01-31", "2013-02-28"), 1);
  assert.equal(monthsBetween("2012-02-29", "2013-02-28"), 12);
  assert.equal(daysBetween("2012-02-01", "2012-03-01"), 29);
  assert.equal(coverMonths("2013-01-01", "2012-01-01"), 0);
  assert.equal(waitingEnded("2010-03-01", "2012-03-01", 24), true);
  assert.equal(waitingEnded("2010-03-01", "2012-02-29", 24), false);
});
test("the moratorium needs sixty months and a claim the rule covers", () => {
  assert.deepEqual(moratorium("2019-01-01", "2024-06-01"), { completed: true, inForce: true, applies: true });
  assert.equal(moratorium("2005-01-01", "2012-01-01").applies, false);
  assert.equal(moratorium("2020-01-01", "2024-06-01").applies, false);
});
