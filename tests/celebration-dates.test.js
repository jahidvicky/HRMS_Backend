const test = require("node:test");
const assert = require("node:assert/strict");
const { nextAnnualDate } = require("../src/utils/celebrationDates");

test("birthdays use calendar days in IST and roll over the year", () => {
    assert.equal(nextAnnualDate("2007-11-01", "2026-10-25").format("YYYY-MM-DD"), "2026-11-01");
    assert.equal(nextAnnualDate("2007-11-01", "2026-11-01").format("YYYY-MM-DD"), "2026-11-01");
    assert.equal(nextAnnualDate("2007-11-01", "2026-11-02").format("YYYY-MM-DD"), "2027-11-01");
});

test("invalid dates are ignored and leap birthdays remain valid", () => {
    assert.equal(nextAnnualDate(null, "2026-01-01"), null);
    assert.equal(nextAnnualDate("invalid", "2026-01-01"), null);
    assert.equal(nextAnnualDate("2008-02-29", "2027-01-01").format("YYYY-MM-DD"), "2027-02-28");
});
