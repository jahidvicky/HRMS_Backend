const Payroll = require("../models/payroll.model");
const PayrollSettings = require("../models/payrollSettings.model");
const User = require("../models/user.model");
const Attendance = require("../models/attendance.model");
const Holiday = require("../models/holiday.model");
const Leave = require("../models/leave.model");
const { calculateSalary } = require("../utils/salary/salaryEngine");
const moment = require("moment-timezone");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const PDFDocument = require("pdfkit");
const { notifyPersonalPayslip } = require("../services/emailNotify");
const { createNotification } = require("./notification.controller");

const MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];
// ─────────────────────────────────────────────
//  HELPER
// ─────────────────────────────────────────────
const isWeekend = (date) => {
    const d = moment(date).tz("Asia/Kolkata").day();
    return d === 0 || d === 6;
};

function round2(n) {
    return Math.round(n * 100) / 100;
}

const createPayslipPassword = () => {
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghijkmnopqrstuvwxyz";
    const digits = "23456789";
    const symbols = "!@#$%&*?";
    const all = upper + lower + digits + symbols;
    const chars = [upper, lower, digits, symbols].map((set) => set[crypto.randomInt(set.length)]);
    while (chars.length < 8) chars.push(all[crypto.randomInt(all.length)]);
    for (let i = chars.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join("");
};

const createEncryptedPayslip = (payroll, password, res) => {
    const employee = payroll.employee || {};
    const ownerPassword = crypto.randomBytes(32).toString("hex");
    const doc = new PDFDocument({
        size: "A4",
        margin: 48,
        userPassword: password,
        ownerPassword,
        pdfVersion: "1.7ext3",
        permissions: { printing: "highResolution", contentAccessibility: true },
        info: { Title: `Payslip ${payroll.month}/${payroll.year}`, Author: "World WebLogic HRMS" },
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", () => {
        if (!res.headersSent) res.status(500).json({ success: false, message: "Could not generate the encrypted payslip." });
    });
    doc.on("end", () => {
        if (res.headersSent) return;
        const filename = `Payslip_${String(employee.employeeId || "employee").replace(/[^a-z0-9_-]/gi, "_")}_${payroll.month}-${payroll.year}.pdf`;
        const buffer = Buffer.concat(chunks);
        res.set({
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Content-Length": buffer.length,
            "Cache-Control": "no-store, private",
        });
        res.send(buffer);
    });

    const pageBottom = () => doc.page.height - doc.page.margins.bottom;
    const section = (label) => {
        if (doc.y + 34 > pageBottom()) doc.addPage();
        doc.moveDown(0.65).font("Helvetica-Bold").fontSize(11).fillColor("#24236b").text(label);
        doc.moveDown(0.35).fillColor("#222222");
    };
    const row = (label, value, options = {}) => {
        if (doc.y + 22 > pageBottom()) doc.addPage();
        const y = doc.y;
        doc.font(options.bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor(options.color || "#333333");
        doc.text(String(label), doc.page.margins.left, y, { width: 350 });
        doc.text(String(value ?? "—"), 405, y, { width: 140, align: "right" });
        doc.moveTo(doc.page.margins.left, y + 15).lineTo(doc.page.width - doc.page.margins.right, y + 15).strokeColor("#e5e7eb").stroke();
        doc.y = y + 21;
    };
    const money = (value) => `INR ${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const monthLabel = `${monthNames[(Number(payroll.month) || 1) - 1] || payroll.month} ${payroll.year}`;
    const lopAmount = payroll.lopAmount || payroll.totalAttendanceDeductions || 0;
    const lopDays = payroll.lopDays || (payroll.perDaySalary ? lopAmount / payroll.perDaySalary : 0);
    const statutoryTotal = Number(payroll.totalStatutoryDeductions || 0);
    const salaryComponents = payroll.salaryStructure || {};
    const componentNames = { basic: "Basic salary", hra: "HRA", specialAllowance: "Special allowance", conveyance: "Conveyance / Internet", otherAllowance: "Other allowance" };

    doc.font("Helvetica-Bold").fontSize(18).fillColor("#24236b").text("WORLD WEBLOGIC PVT LTD");
    doc.moveDown(0.35).fontSize(14).text("SALARY SLIP", { continued: true });
    doc.font("Helvetica").fontSize(10).fillColor("#444444").text(`     Pay period: ${monthLabel}`);
    doc.moveDown(0.4).strokeColor("#635bff").moveTo(48, doc.y).lineTo(547, doc.y).stroke();
    doc.moveDown(0.8);

    section("Employee details");
    row("Employee", employee.name);
    row("Employee ID", employee.employeeId);
    row("Department", employee.department);
    row("Designation", employee.designation);
    row("Joining date", employee.joiningDate ? moment(employee.joiningDate).tz("Asia/Kolkata").format("DD MMM YYYY") : "—");

    section("Attendance & leave summary");
    row("Present days", payroll.presentDays ?? 0);
    row("Half days", payroll.halfDays ?? 0);
    row("Absent days", payroll.absentDays ?? 0);
    row("Paid leave", payroll.paidLeave ?? 0);
    row("Unpaid leave", payroll.unpaidLeave ?? 0);
    row("Sandwich days", payroll.sandwichDays ?? 0);
    row("Unpaid sandwich days", payroll.unpaidSandwichDays ?? 0);
    if (Number(payroll.passedLeaveDays) > 0) {
        row("Unpaid/absent days passed using paid leave", payroll.passedLeaveDays);
        (payroll.leavePassAdjustments || []).forEach((adjustment) => {
            row(`${adjustment.leaveType || "Paid"} leave balance used`, `${adjustment.days} day(s) · ${adjustment.balanceAfter ?? "—"} remaining`);
        });
    }
    row("Holidays", payroll.holidays ?? 0);
    row("Working days", payroll.totalWorkingDays ?? 0);
    row("Calendar days", payroll.totalCalendarDays ?? 0);

    section("Earnings & deductions");
    row("Fixed monthly salary", money(payroll.monthlySalary));
    if (lopAmount > 0) row(`Loss of pay (${lopDays.toFixed(2)} days)`, `- ${money(lopAmount)}`, { color: "#b91c1c" });
    row("Gross earnings", money(payroll.grossEarnings), { bold: true });
    Object.entries(salaryComponents).forEach(([key, component]) => {
        if (Number(component?.amount) > 0) row(component.label || componentNames[key] || key, money(component.amount));
    });
    const statutory = payroll.statutoryDeductions || {};
    Object.entries(statutory).forEach(([key, item]) => {
        if (item && Number(item.amount) > 0) row(item.label || key, `- ${money(item.amount)}`, { color: "#b91c1c" });
    });
    row("Total statutory deductions", `- ${money(statutoryTotal)}`);
    row("Total deductions", `- ${money(payroll.deductions || (lopAmount + statutoryTotal))}`, { bold: true, color: "#b91c1c" });
    row("Net in-hand salary", money(payroll.netSalary), { bold: true, color: "#047857" });

    doc.moveDown(1.5).font("Helvetica").fontSize(8).fillColor("#777777")
        .text(`Generated ${moment().tz("Asia/Kolkata").format("DD MMM YYYY")} · System-generated payslip.`, { align: "left" });
    doc.end();
};

const verifyPayslipPdfPassword = async (req, res) => {
    try {
        const payroll = await Payroll.findById(req.params.id)
            .select("+pdfPasswordHash")
            .populate("employee", "name email employeeId guardianName fatherName parentName department designation role joiningDate dob bankDetails governmentId");
        if (!payroll) return res.status(404).json({ success: false, message: "Payslip not found." });
        const isOwner = payroll.employee?._id?.toString() === req.user._id.toString();
        if (!isOwner || !payroll.isReleased || payroll.status !== "paid") {
            return res.status(404).json({ success: false, message: "Payslip is not available." });
        }
        if (!payroll.pdfPasswordHash) {
            const generatedPassword = createPayslipPassword();
            const hash = await bcrypt.hash(generatedPassword, 12);
            const claimed = await Payroll.findOneAndUpdate(
                { _id: payroll._id, pdfPasswordHash: { $exists: false } },
                { $set: { pdfPasswordHash: hash } },
                { new: true }
            );
            if (claimed && payroll.employee?.email) {
                try {
                    await notifyPersonalPayslip(payroll.employee.email, {
                        employeeName: payroll.employee.name,
                        month: payroll.month,
                        year: payroll.year,
                        netSalary: payroll.netSalary,
                        payslipUrl: null,
                        pdfPassword: generatedPassword,
                    });
                } catch (error) {
                    await Payroll.updateOne({ _id: payroll._id, pdfPasswordHash: hash }, { $unset: { pdfPasswordHash: 1 } });
                    console.error("Payslip password email failed:", error.message);
                    return res.status(503).json({ success: false, message: "Could not send the payslip password email. Please try again." });
                }
                return res.status(409).json({ success: false, message: "We emailed a new password for this payslip. Enter it to download." });
            }
            if (claimed && !payroll.employee?.email) {
                await Payroll.updateOne({ _id: payroll._id, pdfPasswordHash: hash }, { $unset: { pdfPasswordHash: 1 } });
                return res.status(422).json({ success: false, message: "No registered email is available for this payslip." });
            }
            if (claimed) await Payroll.updateOne({ _id: payroll._id, pdfPasswordHash: hash }, { $unset: { pdfPasswordHash: 1 } });
            return res.status(409).json({ success: false, message: "A payslip password was just requested. Check your registered email and try again." });
        }
        const { password } = req.body || {};
        if (typeof password !== "string" || !payroll.pdfPasswordHash || !(await bcrypt.compare(password, payroll.pdfPasswordHash))) {
            return res.status(401).json({ success: false, message: "Incorrect payslip password." });
        }
        return createEncryptedPayslip(payroll, password, res);
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not verify the payslip password." });
    }
};

// ─────────────────────────────────────────────
//  GENERATE PAYROLL  (HR)
// ─────────────────────────────────────────────
const generatePayroll = async (req, res) => {
    let lockedSettings = null;
    const MAX_LOCK_AGE = 30 * 60 * 1000; // 30 minutes
    const now = new Date();
    const staleThreshold = new Date(now.getTime() - MAX_LOCK_AGE);

    try {
        // 1. Atomic Lock check & acquire (handles fresh locks and stale locks)
        lockedSettings = await PayrollSettings.findOneAndUpdate(
            {
                singletonKey: "singleton",
                $or: [
                    { isGeneratingPayroll: false },
                    { isGeneratingPayroll: true, lockAcquiredAt: { $lte: staleThreshold } },
                    { isGeneratingPayroll: true, lockAcquiredAt: null } // Handle corrupt/legacy states safely
                ]
            },
            {
                $set: {
                    isGeneratingPayroll: true,
                    lockAcquiredAt: now
                }
            },
            { new: true }
        );

        if (!lockedSettings) {
            // Either the job is running (and not stale) OR the singleton doesn't exist
            const anySettings = await PayrollSettings.findOne({ singletonKey: "singleton" });
            if (!anySettings) {
                try {
                    lockedSettings = await PayrollSettings.create({
                        singletonKey: "singleton",
                        isGeneratingPayroll: true,
                        lockAcquiredAt: now
                    });
                } catch (err) {
                    if (err.code === 11000) {
                        return res.status(429).json({ success: false, message: "A payroll generation job is already in progress. Please wait." });
                    }
                    throw err;
                }
            } else {
                return res.status(429).json({ success: false, message: "A payroll generation job is already in progress. Please wait." });
            }
        }

        const { month, year, employeeId } = req.body;
        const io = req.app.get("io");

        if (!month || !year) {
            return res.status(400).json({
                success: false,
                message: "month and year are required"
            });
        }

        const generatorRole = req.user.role;

        const allowedTargetRoles = {
            hr: ["employee", "tl"],
            manager: ["employee", "tl", "hr"],
            superadmin: [
                "employee",
                "tl",
                "hr",
                "manager",
                "superadmin",
            ],
        };

        if (!allowedTargetRoles[generatorRole]) {
            return res.status(403).json({
                success: false,
                message: "You are not authorized to generate payroll",
            });
        }

        const m = parseInt(month);
        const y = parseInt(year);

        const nowIST = moment().tz("Asia/Kolkata");
        const currentMonth = nowIST.month() + 1;
        const currentYear = nowIST.year();

        // if (y > currentYear || (y === currentYear && m > currentMonth)) {
        //     return res.status(400).json({ success: false, message: "Cannot generate payroll for future months." });
        // }

        // if (y === currentYear && m === currentMonth) {
        //     const lastDay = nowIST.clone().endOf("month").date();
        //     if (nowIST.date() < lastDay) {
        //         return res.status(400).json({ success: false, message: "Final payroll for the current month can only be generated on the last day of the month. Please use the Salary Preview feature until then." });
        //     }
        // }

        let users;

        if (employeeId) {
            const u = await User.findById(employeeId);

            if (!u) {
                return res.status(404).json({
                    success: false,
                    message: "Employee not found"
                });
            }

            if (!allowedTargetRoles[generatorRole].includes(u.role)) {
                return res.status(403).json({
                    success: false,
                    message: `You are not authorized to generate payroll for ${u.role}`,
                });
            }

            if (
                generatorRole !== "superadmin" &&
                u._id.toString() === req.user._id.toString()
            ) {
                return res.status(403).json({
                    success: false,
                    message: "You cannot generate your own payroll",
                });
            }

            users = [u];
        } else {
            // Boundaries of the payroll period being generated (IST)
            const periodStart = moment
                .tz(`${y}-${m}-01`, "YYYY-M-DD", "Asia/Kolkata")
                .startOf("day")
                .toDate();

            const periodEnd = moment
                .tz(`${y}-${m}-01`, "YYYY-M-DD", "Asia/Kolkata")
                .endOf("month")
                .toDate();

            // HR:
            //   Employee + TL
            //
            // Manager:
            //   Employee + TL + HR
            //
            // Superadmin:
            //   Everyone
            const targetRoles = allowedTargetRoles[generatorRole];

            users = await User.find({
                role: { $in: targetRoles },

                "salary.monthly": { $gt: 0 },

                joiningDate: {
                    $lte: periodEnd
                },

                $and: [
                    {
                        // Exclude employees who left before
                        // the payroll period started.
                        $nor: [
                            {
                                exitDate: {
                                    $lt: periodStart
                                }
                            },
                            {
                                relievingDate: {
                                    $lt: periodStart
                                }
                            },
                        ],
                    },

                    {
                        $or: [
                            {
                                deletedAt: null
                            },
                            {
                                deletedAt: {
                                    $exists: false
                                }
                            },
                            {
                                deletedAt: {
                                    $gte: periodStart
                                }
                            },
                        ],
                    },
                ],
            });
        }

        const results = [];
        const skipped = [];
        const errors = [];

        for (const user of users) {
            try {
                const exists = await Payroll.findOne({ employee: user._id, month: m, year: y });
                if (exists) {
                    skipped.push({ name: user.name, reason: "Already generated" });
                    continue;
                }

                const isCurrentMonth = (m === nowIST.month() + 1 && y === nowIST.year());
                const mode = isCurrentMonth ? "earned" : "final";

                const data = await calculateSalary(user._id, m, y, mode);
                if (!data) {
                    skipped.push({ name: user.name, reason: "No salary configured" });
                    continue;
                }

                const payroll = await Payroll.create({
                    employee: user._id,
                    month: m,
                    year: y,
                    generatedBy: req.user._id,
                    status: "draft",
                    isReleased: false,
                    ...data,
                });

                results.push(payroll);

            } catch (err) {
                if (err.code === 11000) {
                    skipped.push({ name: user.name, reason: "Duplicate generation attempt" });
                } else {
                    errors.push({ name: user.name, error: err.message });
                }
            }
        }

        res.status(201).json({
            success: true,
            message: `Generated ${results.length} payslip(s)`,
            generated: results.length,
            skipped: skipped.length,
            errors: errors.length,
            details: { skipped, errors },
            payrolls: results,
        });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    } finally {
        if (lockedSettings) {
            await PayrollSettings.updateOne(
                { singletonKey: "singleton" },
                { $set: { isGeneratingPayroll: false, lockAcquiredAt: null } }
            );
        }
    }
};

// ─────────────────────────────────────────────
//  GET ALL PAYROLLS  (HR)
// ─────────────────────────────────────────────
const getAllPayrolls = async (req, res) => {
    try {
        const { month, year, status } = req.query;
        const filter = {};
        if (month) filter.month = parseInt(month);
        if (year) filter.year = parseInt(year);
        if (status) filter.status = status;

        let employeeMatch = {};

        if (req.user.role === "hr") {
            employeeMatch = {
                role: { $in: ["employee", "tl"] }
            };
        } else if (req.user.role === "manager") {
            employeeMatch = {
                role: { $in: ["employee", "tl", "hr"] }
            };
        } else if (req.user.role === "superadmin") {
            employeeMatch = {
                role: {
                    $in: [
                        "employee",
                        "tl",
                        "hr",
                        "manager",
                        "superadmin"
                    ]
                }
            };
        }

        const payrolls = await Payroll.find(filter)
            .populate({
                path: "employee",
                match: employeeMatch,
                select: "name email employeeId guardianName fatherName parentName department designation role joiningDate dob salary bankDetails governmentId exitDate relievingDate deletedAt"
            })
            .populate("paidBy", "name")
            .sort({
                year: -1,
                month: -1,
                createdAt: -1
            });

        const filteredPayrolls = payrolls.filter(p => {
            if (!p.employee) return false;
            if (p.status === "paid") return true;

            const periodStart = moment
                .tz(`${p.year}-${p.month}-01`, "YYYY-M-DD", "Asia/Kolkata")
                .startOf("day")
                .toDate();
            const periodEnd = moment
                .tz(`${p.year}-${p.month}-01`, "YYYY-M-DD", "Asia/Kolkata")
                .endOf("month")
                .toDate();

            const exitedBeforePeriod =
                (p.employee.exitDate && p.employee.exitDate < periodStart) ||
                (p.employee.relievingDate && p.employee.relievingDate < periodStart) ||
                (p.employee.deletedAt && p.employee.deletedAt < periodStart);
            const joinedAfterPeriod =
                p.employee.joiningDate && p.employee.joiningDate > periodEnd;

            return !exitedBeforePeriod && !joinedAfterPeriod;
        });

        res.json({ success: true, count: filteredPayrolls.length, payrolls: filteredPayrolls });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
// ─────────────────────────────────────────────
//  MARK AS PAID  (HR)
// ─────────────────────────────────────────────
const markAsPaid = async (req, res) => {
    try {
        const { id } = req.params;
        const { remarks } = req.body;
        const io = req.app.get("io");

        const payroll = await Payroll.findById(id).populate("employee", "name email _id");
        if (!payroll) return res.status(404).json({ success: false, message: "Payroll not found" });

        if (payroll.status === "paid") {
            return res.status(400).json({ success: false, message: "Already marked as paid" });
        }

        payroll.status = "paid";
        const payslipPassword = createPayslipPassword();
        const pdfPasswordHash = await bcrypt.hash(payslipPassword, 12);
        payroll.pdfPasswordHash = pdfPasswordHash;
        payroll.paidAt = moment().tz("Asia/Kolkata").toDate();
        payroll.paidBy = req.user._id;
        payroll.remarks = remarks || "";

        // Auto-release to employee when marked as paid
        payroll.isReleased = true;
        payroll.releasedAt = moment().tz("Asia/Kolkata").toDate();
        payroll.releasedBy = req.user._id;

        await payroll.save();

        // ── Notify this employee only ──
        const emp = payroll.employee;
        if (emp) {
            createNotification(
                io,
                emp._id,
                "Salary Credited 💵",
                `Your salary for ${MONTHS[payroll.month - 1]} ${payroll.year} has been processed. Net pay: ₹${(payroll.netSalary || 0).toLocaleString("en-IN")}`,
                "payroll",
                { payrollId: payroll._id, month: payroll.month, year: payroll.year }
            ).catch(err => console.error("Notification error:", err));

            if (emp.email) {
                notifyPersonalPayslip(emp.email, {
                    employeeName: emp.name,
                    month: payroll.month,
                    year: payroll.year,
                    netSalary: payroll.netSalary,
                    payslipUrl: null,
                    pdfPassword: payslipPassword,
                }).catch(async (err) => {
                    await Payroll.updateOne({ _id: payroll._id, pdfPasswordHash }, { $unset: { pdfPasswordHash: 1 } });
                    console.error("Email error:", err);
                });
            }
        }

        payroll.pdfPasswordHash = undefined;
        res.json({ success: true, message: "Marked as paid", payroll });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  BULK MARK PAID  (HR)
// ─────────────────────────────────────────────
const bulkMarkPaid = async (req, res) => {
    try {
        const { ids, remarks } = req.body;
        const io = req.app.get("io");

        if (!ids?.length) return res.status(400).json({ success: false, message: "ids array required" });

        const payrolls = await Payroll.find({ _id: { $in: ids }, status: "draft" })
            .populate("employee", "name email _id");

        let count = 0;
        for (const p of payrolls) {
            const payslipPassword = createPayslipPassword();
            p.pdfPasswordHash = await bcrypt.hash(payslipPassword, 12);
            p.status = "paid";
            p.paidAt = moment().tz("Asia/Kolkata").toDate();
            p.paidBy = req.user._id;
            p.remarks = remarks || "";

            // Auto-release to employee when marked as paid
            p.isReleased = true;
            p.releasedAt = moment().tz("Asia/Kolkata").toDate();
            p.releasedBy = req.user._id;

            await p.save();
            count++;

            // ── Notify each selected employee individually ──
            const emp = p.employee;
            if (emp) {
                createNotification(
                    io,
                    emp._id,
                    "Salary Credited 💵",
                    `Your salary for ${MONTHS[p.month - 1]} ${p.year} has been processed. Net pay: ₹${(p.netSalary || 0).toLocaleString("en-IN")}`,
                    "payroll",
                    { payrollId: p._id, month: p.month, year: p.year }
                ).catch(err => console.error(`Notification error for ${emp.name}:`, err));

                if (emp.email) {
                    notifyPersonalPayslip(emp.email, {
                        employeeName: emp.name,
                        month: p.month,
                        year: p.year,
                        netSalary: p.netSalary,
                        payslipUrl: null,
                        pdfPassword: payslipPassword,
                    }).catch(async (err) => {
                        await Payroll.updateOne({ _id: p._id, pdfPasswordHash: p.pdfPasswordHash }, { $unset: { pdfPasswordHash: 1 } });
                        console.error(`Email error for ${emp.name}:`, err);
                    });
                }
            }
        }

        res.json({ success: true, message: `${count} payroll(s) marked as paid` });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  DELETE PAYROLL  (HR — draft only)
// ─────────────────────────────────────────────
const deletePayroll = async (req, res) => {
    try {
        const payroll = await Payroll.findById(req.params.id);
        if (!payroll) return res.status(404).json({ success: false, message: "Payroll not found" });
        if (payroll.status === "paid") {
            return res.status(400).json({ success: false, message: "Cannot delete a paid payroll" });
        }
        await Payroll.findByIdAndDelete(req.params.id);
        res.json({ success: true, message: "Payroll deleted" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  GET MY PAYROLLS  (Employee)
// ─────────────────────────────────────────────
const getMyPayrolls = async (req, res) => {
    try {
        // Employees only see released payrolls; HR/Manager see all their own
        const isAdminViewer = ["hr", "manager", "superadmin"].includes(req.user.role);
        const filter = { employee: req.user._id };
        if (!isAdminViewer) {
            filter.isReleased = true;
        }

        let employeeMatch = {};

        if (req.user.role === "hr") {
            employeeMatch = {
                role: { $in: ["employee", "tl"] }
            };
        } else if (req.user.role === "manager") {
            employeeMatch = {
                role: { $in: ["employee", "tl", "hr"] }
            };
        } else if (req.user.role === "superadmin") {
            employeeMatch = {
                role: {
                    $in: [
                        "employee",
                        "tl",
                        "hr",
                        "manager",
                        "superadmin"
                    ]
                }
            };
        }

        const payrolls = await Payroll.find(filter)
            .populate({
                path: "employee",
                match: employeeMatch,
                select: isAdminViewer
                    ? "name email employeeId guardianName fatherName parentName department designation role joiningDate dob salary bankDetails governmentId exitDate relievingDate deletedAt"
                    : "name employeeId role"
            })
            .populate("paidBy", "name")
            .sort({
                year: -1,
                month: -1,
                createdAt: -1
            });

        const visiblePayrolls = isAdminViewer ? payrolls : payrolls.map((entry) => {
            const item = entry.toObject();
            [
                "monthlySalary", "perDaySalary", "halfDaySalary", "grossEarnings", "salaryStructure",
                "statutoryDeductions", "totalStatutoryDeductions", "absentAmt", "halfDayDeduct",
                "unpaidLeaveAmt", "lopDays", "lopAmount", "perDaySalary", "presentEarning", "halfDayEarning", "paidLeaveEarning", "basicEarnings",
                "halfDayEarnings", "overtimePay", "totalAttendanceDeductions", "deductions", "netSalary",
            ].forEach((field) => delete item[field]);
            return item;
        });
        res.json({ success: true, count: visiblePayrolls.length, payrolls: visiblePayrolls });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  GET SINGLE PAYROLL  (HR or owner)
// ─────────────────────────────────────────────
const getPayroll = async (req, res) => {
    try {
        const payroll = await Payroll.findById(req.params.id)
            .populate(
                "employee",
                "name email employeeId guardianName fatherName parentName department designation role joiningDate dob salary bankDetails governmentId"
            )
            .populate("paidBy", "name");

        if (!payroll) return res.status(404).json({ success: false, message: "Payroll not found" });

        const isOwner =
            payroll.employee._id.toString() === req.user._id.toString();

        const isPayrollAdmin =
            ["hr", "manager", "superadmin"].includes(req.user.role);

        if (!isOwner && !isPayrollAdmin) {
            return res.status(403).json({
                success: false,
                message: "Not authorized"
            });
        }

        // Employee can only view if payroll is released (paid)
        if (isOwner && !isPayrollAdmin && !payroll.isReleased) {
            return res.status(403).json({ success: false, message: "Payslip not yet released by HR" });
        }

        if (isOwner && !isPayrollAdmin) {
            return res.status(403).json({ success: false, message: "Use the payslip password to access the downloadable payslip." });
        }

        res.json({ success: true, payroll });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  PAYROLL SUMMARY STATS  (HR dashboard)
// ─────────────────────────────────────────────
const getPayrollStats = async (req, res) => {
    try {
        const { month, year } = req.query;
        const filter = {};
        if (month) filter.month = parseInt(month);
        if (year) filter.year = parseInt(year);

        const validEmployees = await User.find({ role: { $nin: ["manager", "superadmin"] } }).select("_id").lean();
        const validIds = validEmployees.map(u => u._id);

        filter.employee = { $in: validIds };

        const all = await Payroll.find(filter);
        const paid = all.filter(p => p.status === "paid");
        const draft = all.filter(p => p.status === "draft");

        const totalNet = all.reduce((s, p) => s + p.netSalary, 0);
        const paidAmount = paid.reduce((s, p) => s + p.netSalary, 0);
        const draftAmount = draft.reduce((s, p) => s + p.netSalary, 0);

        res.json({
            success: true,
            stats: {
                total: all.length,
                paid: paid.length,
                draft: draft.length,
                totalNet: round2(totalNet),
                paidAmount: round2(paidAmount),
                draftAmount: round2(draftAmount),
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


const getSalaryPreview = async (req, res) => {
    try {
        const { employeeId, month, year } = req.query;

        if (!employeeId || !month || !year) {
            return res.status(400).json({ success: false, message: "employeeId, month and year are required" });
        }

        const isAdmin = ["hr", "manager", "superadmin"].includes(req.user.role);
        if (employeeId !== req.user._id.toString() && !isAdmin) {
            return res.status(403).json({ success: false, message: "Unauthorized salary preview" });
        }

        const m = parseInt(month);
        const y = parseInt(year);

        const earned = await calculateSalary(employeeId, m, y, "earned");
        const projected = await calculateSalary(employeeId, m, y, "projected");

        if (!earned || !projected) {
            return res.status(404).json({ success: false, message: "No salary configuration found for this employee or user not found" });
        }

        res.json({
            success: true,
            preview: {
                monthlySalary: earned.monthlySalary,
                presentDays: earned.presentDays,
                absentDays: earned.absentDays,
                halfDays: earned.halfDays,
                paidLeave: earned.paidLeave,
                unpaidLeave: earned.unpaidLeave,
                sandwichDays: earned.sandwichDays,
                unpaidSandwichDays: earned.unpaidSandwichDays,
                lopDays: earned.lopDays,
                lopAmount: earned.lopAmount,
                attendanceDeductions: earned.totalAttendanceDeductions,

                // Value Rename: represents actual earned amount till today
                earnedTillDate: earned.grossEarnings,

                // Projections for month end
                projectedMonthEndGross: projected.grossEarnings,
                projectedMonthEndTDS: projected.statutoryDeductions.tds.amount,
                projectedMonthEndNet: projected.netSalary,

                // Useful for UI badges
                isCurrentMonth: (new Date().getMonth() + 1 === m && new Date().getFullYear() === y)
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const releasePayroll = async (req, res) => {
    try {
        const { id } = req.params;
        const payroll = await Payroll.findById(id);
        if (!payroll) return res.status(404).json({ success: false, message: "Payroll not found" });

        if (payroll.isReleased) {
            return res.status(400).json({ success: false, message: "Already released" });
        }

        payroll.isReleased = true;
        payroll.releasedAt = moment().tz("Asia/Kolkata").toDate();
        payroll.releasedBy = req.user._id;
        await payroll.save();

        res.json({ success: true, message: "Payslip released to employee", payroll });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};



// ─────────────────────────────────────────────
//  BULK RECALCULATE PAYROLL (HR — refresh all drafts for a month)
// ─────────────────────────────────────────────
const bulkRecalculatePayroll = async (req, res) => {
    try {
        const { month, year } = req.body || {};
        if (!month || !year) {
            return res.status(400).json({ success: false, message: "month and year are required" });
        }

        const drafts = await Payroll.find({ month: parseInt(month), year: parseInt(year), status: "draft" });
        const nowIST = moment().tz("Asia/Kolkata");
        const isCurrentMonth = (parseInt(month) === nowIST.month() + 1 && parseInt(year) === nowIST.year());
        const mode = isCurrentMonth ? "earned" : "final";

        let updated = 0;
        const failed = [];

        for (const p of drafts) {
            try {
                const data = await calculateSalary(p.employee, p.month, p.year, mode, {
                    passedLeaveDays: p.passedLeaveDays || 0,
                });
                if (data) {
                    Object.assign(p, data);
                    await p.save();
                    updated++;
                } else {
                    failed.push(p._id);
                }
            } catch (err) {
                failed.push(p._id);
            }
        }

        res.json({ success: true, message: `Recalculated ${updated} draft payroll(s)`, updated, failed });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const getLeavePassOptions = async (req, res) => {
    try {
        const payroll = await Payroll.findById(req.params.id);
        if (!payroll) return res.status(404).json({ success: false, message: "Payroll record not found" });
        if (payroll.status !== "draft") {
            return res.status(400).json({ success: false, message: "Leave can only be passed on a draft payroll." });
        }

        const employee = await User.findById(payroll.employee).select("leaveBalance").lean();
        if (!employee) return res.status(404).json({ success: false, message: "Employee not found" });

        const nowIST = moment().tz("Asia/Kolkata");
        const isCurrentMonth = payroll.month === nowIST.month() + 1 && payroll.year === nowIST.year();
        const mode = isCurrentMonth ? "earned" : "final";
        const passedLeaveDays = Number(payroll.passedLeaveDays) || 0;
        const salary = await calculateSalary(payroll.employee, payroll.month, payroll.year, mode, { passedLeaveDays });
        const leaveBalances = ["casual", "sick", "earned"].reduce((result, type) => {
            const balance = employee.leaveBalance?.[type] || {};
            result[type] = round2(Math.max(0, Number(balance.total || 0) - Number(balance.used || 0)));
            return result;
        }, {});

        return res.json({
            success: true,
            passableDays: salary?.remainingPassableDays || 0,
            alreadyPassedDays: passedLeaveDays,
            leaveBalances,
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

const passUnpaidLeave = async (req, res) => {
    let debitedUserId = null;
    let debitedPath = null;
    let debitedDays = 0;
    let payrollSaved = false;
    try {
        const days = Number(req.body?.days);
        const leaveType = req.body?.leaveType;
        if (!Number.isFinite(days) || days <= 0 || Math.round(days * 2) !== days * 2) {
            return res.status(400).json({ success: false, message: "Enter a positive number of days in 0.5-day increments." });
        }
        if (!["casual", "sick", "earned"].includes(leaveType)) {
            return res.status(400).json({ success: false, message: "Choose a valid paid leave balance." });
        }

        const payroll = await Payroll.findById(req.params.id);
        if (!payroll) return res.status(404).json({ success: false, message: "Payroll record not found" });
        if (payroll.status !== "draft") {
            return res.status(400).json({ success: false, message: "Leave can only be passed before payroll is marked paid." });
        }

        const previousPassDays = Number(payroll.passedLeaveDays) || 0;
        const nowIST = moment().tz("Asia/Kolkata");
        const isCurrentMonth = payroll.month === nowIST.month() + 1 && payroll.year === nowIST.year();
        const mode = isCurrentMonth ? "earned" : "final";
        const currentCalculation = await calculateSalary(payroll.employee, payroll.month, payroll.year, mode, {
            passedLeaveDays: previousPassDays,
        });
        if (!currentCalculation || days > currentCalculation.remainingPassableDays) {
            return res.status(400).json({
                success: false,
                message: `You can pass up to ${currentCalculation?.remainingPassableDays || 0} more unpaid/absent day(s).`,
            });
        }

        const nextPassDays = round2(previousPassDays + days);
        const nextCalculation = await calculateSalary(payroll.employee, payroll.month, payroll.year, mode, {
            passedLeaveDays: nextPassDays,
        });
        if (!nextCalculation) return res.status(400).json({ success: false, message: "Could not recalculate this payroll." });

        const balancePath = `leaveBalance.${leaveType}`;
        const updatedUser = await User.findOneAndUpdate({
            _id: payroll.employee,
            $expr: {
                $gte: [
                    { $subtract: [{ $ifNull: [`$${balancePath}.total`, 0] }, { $ifNull: [`$${balancePath}.used`, 0] }] },
                    days,
                ],
            },
        }, { $inc: { [`${balancePath}.used`]: days } }, { new: true }).select("leaveBalance");

        if (!updatedUser) {
            return res.status(400).json({ success: false, message: `Not enough ${leaveType} leave balance to pass ${days} day(s).` });
        }
        debitedUserId = payroll.employee;
        debitedPath = `${balancePath}.used`;
        debitedDays = days;

        Object.assign(payroll, nextCalculation);
        const balanceAfter = updatedUser.leaveBalance?.[leaveType] || {};
        payroll.leavePassAdjustments.push({
            days,
            leaveType,
            balanceAfter: round2(Math.max(0, Number(balanceAfter.total || 0) - Number(balanceAfter.used || 0))),
            appliedBy: req.user._id,
            appliedAt: new Date(),
        });
        await payroll.save();
        payrollSaved = true;

        const saved = await Payroll.findById(payroll._id)
            .populate("employee", "name employeeId role")
            .populate("leavePassAdjustments.appliedBy", "name");
        const balance = balanceAfter;
        return res.json({
            success: true,
            message: `${days} day(s) passed and payroll recalculated.`,
            payroll: saved,
            updatedBalance: {
                leaveType,
                total: Number(balance.total || 0),
                used: Number(balance.used || 0),
                available: round2(Math.max(0, Number(balance.total || 0) - Number(balance.used || 0))),
            },
        });
    } catch (error) {
        if (!payrollSaved && debitedUserId && debitedPath && debitedDays) {
            await User.updateOne({ _id: debitedUserId }, { $inc: { [debitedPath]: -debitedDays } }).catch(() => {});
        }
        return res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    generatePayroll,
    getAllPayrolls,
    markAsPaid,
    bulkMarkPaid,
    deletePayroll,
    getMyPayrolls,
    verifyPayslipPdfPassword,
    getPayroll,
    getPayrollStats,
    getSalaryPreview,
    releasePayroll,
    bulkRecalculatePayroll,
    getLeavePassOptions,
    passUnpaidLeave,

};
