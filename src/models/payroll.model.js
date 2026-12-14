const mongoose = require("mongoose");

const payrollSchema = new mongoose.Schema(
    {
        employee: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },

        // ── Period ──────────────────────────────────
        month: { type: Number, required: true },   // 1–12
        year: { type: Number, required: true },   // e.g. 2025

        // ── Salary Figures ───────────────────────────
        monthlySalary: { type: Number, required: true },
        perDaySalary: { type: Number, required: true },
        halfDaySalary: { type: Number, default: 0 },
        grossEarnings: { type: Number, default: 0 },

        // ── Salary Structure Snapshot (at time of generation) ──
        salaryStructure: {
            basic: { enabled: Boolean, percent: Number, amount: Number },
            hra: { enabled: Boolean, percent: Number, amount: Number },
            specialAllowance: { enabled: Boolean, percent: Number, amount: Number },
            conveyance: { enabled: Boolean, percent: Number, amount: Number },
            otherAllowance: { enabled: Boolean, percent: Number, amount: Number },
        },

        // ── Statutory Deductions Snapshot ────────────
        statutoryDeductions: {
            pf: { enabled: Boolean, percent: Number, amount: Number, label: String, pfNumber: String },
            esi: { enabled: Boolean, percent: Number, amount: Number, label: String, esiNumber: String },
            professionalTax: { enabled: Boolean, fixedAmount: Number, amount: Number, label: String },
            tds: { 
                amount: Number, 
                label: String,
                // Projection data (Source of Truth)
                annualGross: Number,
                standardDeduction: Number,
                taxableIncome: Number,
                annualTax: Number,
                effectiveRate: Number
            },
        },
        totalStatutoryDeductions: { type: Number, default: 0 },

        // ── Attendance Breakdown ─────────────────────
        presentDays: { type: Number, default: 0 },
        halfDays: { type: Number, default: 0 },
        absentDays: { type: Number, default: 0 },
        paidLeave: { type: Number, default: 0 },
        unpaidLeave: { type: Number, default: 0 },
        sandwichDays: { type: Number, default: 0 },
        unpaidSandwichDays: { type: Number, default: 0 },
        passedLeaveDays: { type: Number, default: 0 },
        passableUnpaidDays: { type: Number, default: 0 },
        remainingPassableDays: { type: Number, default: 0 },
        lopBreakdown: {
            absentDays: { type: Number, default: 0 },
            unpaidLeaveDays: { type: Number, default: 0 },
            halfDayDays: { type: Number, default: 0 },
            unpaidSandwichDays: { type: Number, default: 0 },
            passedLeaveDays: { type: Number, default: 0 },
            baseUnpaidLeaveDays: { type: Number, default: 0 },
            baseHalfDayDays: { type: Number, default: 0 },
            passedUnpaidLeaveDays: { type: Number, default: 0 },
            passedAbsentDays: { type: Number, default: 0 },
            passedHalfDayDays: { type: Number, default: 0 },
        },
        leavePassAdjustments: [{
            days: { type: Number, required: true },
            leaveType: { type: String, enum: ["casual", "sick", "earned"], required: true },
            balanceAfter: { type: Number, default: 0 },
            appliedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
            appliedAt: { type: Date, default: Date.now },
        }],
        lopDays: { type: Number, default: 0 },
        lopAmount: { type: Number, default: 0 },
        holidays: { type: Number, default: 0 },
        weekends: { type: Number, default: 0 },
        totalWorkingDays: { type: Number, default: 0 },
        totalCalendarDays: { type: Number, default: 0 },

        // ── Attendance Deductions ────────────────────
        absentAmt: { type: Number, default: 0 },
        halfDayDeduct: { type: Number, default: 0 },
        unpaidLeaveAmt: { type: Number, default: 0 },

        // ── Earnings breakdown (from salaryEngine) ───────
        presentEarning: { type: Number, default: 0 },
        halfDayEarning: { type: Number, default: 0 },
        paidLeaveEarning: { type: Number, default: 0 },
        basicEarnings: { type: Number, default: 0 }, // kept for backward compat
        halfDayEarnings: { type: Number, default: 0 }, // kept for backward compat
        overtimePay: { type: Number, default: 0 },

        // ── Deductions breakdown ─────────────────────────
        totalAttendanceDeductions: { type: Number, default: 0 },
        deductions: { type: Number, default: 0 }, // total = attendance + statutory

        netSalary: { type: Number, required: true },

        // ── Status ───────────────────────────────────
        status: {
            type: String,
            enum: ["draft", "paid"],
            default: "draft",
        },
        pdfPasswordHash: { type: String, select: false },
        paidAt: { type: Date },
        paidBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        remarks: { type: String, default: "" },

        // ── Generation metadata ──────────────────────
        generatedAt: { type: Date, default: Date.now },
        generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

        // ── Visibility ───────────────────────────────
        // false = only HR/Manager can see; true = employee can see + download
        isReleased: { type: Boolean, default: false },
        releasedAt: { type: Date, default: null },
        releasedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

// Unique payslip per employee per month/year
payrollSchema.index({ employee: 1, month: 1, year: 1 }, { unique: true });

module.exports = mongoose.model("Payroll", payrollSchema);
