const moment = require("moment-timezone");

// Birth dates and joining dates are calendar dates in the HRMS time zone.
const nextAnnualDate = (date, reference) => {
    if (!date) return null;
    if (typeof date === "string" && !moment(date, moment.ISO_8601, true).isValid()) return null;
    if (typeof reference === "string" && !moment(reference, moment.ISO_8601, true).isValid()) return null;
    const original = moment.tz(date, "Asia/Kolkata");
    const today = moment.tz(reference, "Asia/Kolkata").startOf("day");
    if (!original.isValid() || !today.isValid()) return null;
    let next = original.clone().year(today.year()).startOf("day");
    if (next.isBefore(today)) next = original.clone().year(today.year() + 1).startOf("day");
    return next;
};

module.exports = { nextAnnualDate };
