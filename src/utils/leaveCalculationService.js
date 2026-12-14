const moment = require("moment-timezone");
const attendanceService = require("./attendanceService");

const isNonWorkingDate = (day) => {
    const weekday = moment.tz(day.dateString, "YYYY-MM-DD", "Asia/Kolkata").day();
    return weekday === 0 || weekday === 6 || !!day.holidayName;
};

/**
 * Calculates leave deductions considering the sandwich policy.
 * 
 * Logic:
 * If a weekend or holiday is "sandwiched" between two leave days, it counts as leave.
 * 
 * Intervening non-working days (weekends/holidays) are counted as leaves ONLY IF:
 * 1. SANDWICH_POLICY_ENABLED is true.
 * 2. There is an approved leave immediately before the non-working period.
 * 3. There is an approved leave immediately after the non-working period.
 * 
 * @param {string} userId - The user ID.
 * @param {Date} startDate - Start of the month/range.
 * @param {Date} endDate - End of the month/range.
 */
const calculateDeductibleLeaves = async (userId, startDate, endDate) => {
    const grid = await attendanceService.getAttendanceGrid(userId, startDate, endDate);
    const isSandwichEnabled = process.env.SANDWICH_POLICY_ENABLED === "true";

    if (!isSandwichEnabled) {
        return grid.filter(day => day.status === "leave" && !isNonWorkingDate(day)).length;
    }

    let deductibleCount = 0;
    const processedGrid = grid.map(day => {
        const policyStatus = day.status === "leave" && isNonWorkingDate(day)
            ? (day.holidayName ? "holiday" : "weekend")
            : day.status;
        return { ...day, policyStatus, isDeducted: false };
    });

    for (let i = 0; i < processedGrid.length; i++) {
        const current = processedGrid[i];

        // 1. Direct Leave is always deducted
        if (current.policyStatus === "leave") {
            current.isDeducted = true;
            deductibleCount++;
            continue;
        }

        // 2. Check for Sandwich (Weekend or Holiday)
        if (current.policyStatus === "weekend" || current.policyStatus === "holiday") {
            // Check backwards for nearest non-sandwich day
            let prevLeave = false;
            for (let j = i - 1; j >= 0; j--) {
                if (processedGrid[j].policyStatus === "leave") {
                    prevLeave = true;
                    break;
                }
                if (processedGrid[j].policyStatus !== "weekend" && processedGrid[j].policyStatus !== "holiday") {
                    break;
                }
            }

            // Check forwards for nearest non-sandwich day
            let nextLeave = false;
            for (let k = i + 1; k < processedGrid.length; k++) {
                if (processedGrid[k].policyStatus === "leave") {
                    nextLeave = true;
                    break;
                }
                if (processedGrid[k].policyStatus !== "weekend" && processedGrid[k].policyStatus !== "holiday") {
                    break;
                }
            }

            if (prevLeave && nextLeave) {
                current.isDeducted = true;
                deductibleCount++;
            }
        }
    }

    return {
        totalDeductedDays: deductibleCount,
        breakdown: processedGrid.map(d => ({
            date: d.dateString,
            status: d.policyStatus,
            isDeductedAsLeave: d.isDeducted
        }))
    };
};

/**
 * Calculates Loss of Pay (LOP) days.
 * LOP = (Working Days - Worked Days - Sandwich Adjusted Leaves)
 * But a simpler way: LOP = Absent Days + (Sandwich effect on unpaid leaves if any)
 * Actually, for this system: LOP = Absent Days. 
 * Sandwich only affects Leave Balance deduction.
 * 
 * However, if leave balance is exhausted, Sandwich leaves become LOP.
 */
const calculatePayrollDays = async (userId, month, year) => {
    const startOfMonthMoment = moment.tz(`${year}-${String(month).padStart(2, "0")}-01`, "Asia/Kolkata").startOf("month");
    const endOfMonthMoment = startOfMonthMoment.clone().endOf("month");
    const startOfMonth = startOfMonthMoment.toDate();
    const endOfMonth = endOfMonthMoment.toDate();

    const grid = await attendanceService.getAttendanceGrid(userId, startOfMonth, endOfMonth);
    const sandwichData = await calculateDeductibleLeaves(userId, startOfMonth, endOfMonth);

    const stats = attendanceService.calculateStats(grid);
    const todayStr = moment().tz("Asia/Kolkata").format("YYYY-MM-DD");
    const eligibleDays = grid.filter((day) => day.dateString <= todayStr &&
        !["not_joined", "inactive", "pre_system"].includes(day.status));
    // AttendanceGrid gives approved half-day leave a `half-day` status. Keep
    // that separate from half-day attendance so leave is not charged twice.
    const actualLeaveDays = eligibleDays.filter((day) => day.status === "leave" && !isNonWorkingDate(day)).length;
    const halfDayAttendanceDays = eligibleDays.filter((day) =>
        day.isHalfDay && !day.isHalfDayLeave && !day.eightHourPassUsed && !day.isShortLeave &&
        ["present", "late", "half-day", "short-leave"].includes(day.status)
    ).length;
    const exemptHalfDays = eligibleDays.filter((day) =>
        day.isHalfDay && !day.isHalfDayLeave && (day.eightHourPassUsed || day.isShortLeave)
    ).length;
    const halfDayLeaveDays = eligibleDays.filter((day) =>
        day.status === "half-day" && day.isHalfDayLeave && !isNonWorkingDate(day)
    ).length * 0.5;

    // Total days in month (excluding not_joined and future)
    // LOP Days = Absent Days + (Sandwich Days that are not covered by leave balance)
    // For simplicity in this requirement, we return the sandwich-adjusted leave count
    // and the raw absent count. The payroll logic will combine them.

    return {
        workedDays: stats.workedDays,
        absentDays: stats.absent,
        halfDays: Math.max(0, stats.halfDay - exemptHalfDays),
        leaveDaysWithSandwich: sandwichData.totalDeductedDays,
        actualLeaveDays,
        totalApprovedLeaveDays: actualLeaveDays + halfDayLeaveDays,
        halfDayAttendanceDays,
        halfDayLeaveDays,
        sandwichDaysAdded: Math.max(0, sandwichData.totalDeductedDays - actualLeaveDays),
        workingDays: stats.workingDays,
        attendancePercentage: stats.attendancePercentage,
        sandwichBreakdown: sandwichData.breakdown
    };
};

module.exports = {
    calculateDeductibleLeaves,
    calculatePayrollDays
};
