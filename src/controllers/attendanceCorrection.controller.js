const AttendanceCorrection = require("../models/attendanceCorrection.model");
const Attendance = require("../models/attendance.model");
const User = require("../models/user.model");
const { createNotification, broadcastNotification } = require("./notification.controller");
const Holiday = require("../models/holiday.model");
const Leave = require("../models/leave.model");
const moment = require("moment-timezone");
const { notifyAttendanceCorrectionForReview } = require("../services/emailNotify");
const { sendRequestEmailToReviewers } = require("../services/requestEmailNotifications");
const { getMissingPunchAction } = require("../utils/attendanceMissingPunch");


const LATE_TRIGGER = 10 * 60 + 15;   // 10:15 → late, quota consumed
const LATE_CUTOFF = 10 * 60 + 30;   // 10:30 → half-day, quota not consumed
const ONTIME_CUTOFF_P2 = 10 * 60 + 5;  // 10:05 → grace when quota exhausted
const MONTHLY_LATE_QUOTA = 3;

// ─────────────────────────────────────────────
//  HELPER — rebuild work hours after a correction
// ─────────────────────────────────────────────
const recalcWorkHours = (punchIn, punchOut) => {
    if (!punchIn || !punchOut) return 0;
    return parseFloat(((punchOut - punchIn) / (1000 * 60 * 60)).toFixed(2));
};


const applyCorrection = async (correction, hrUserId, { keepAuditSnapshot = false } = {}) => {
    const correctionDateIST = moment(correction.date).tz("Asia/Kolkata");
    const dateString = correctionDateIST.format("YYYY-MM-DD");
    const dayStart = correctionDateIST.clone().startOf("day").toDate();

    // ── Always re-fetch the latest attendance doc at approval time ──────────
    // (employee may have punched out AFTER submitting the correction request)
    let attendance = await Attendance.findOne({
        user: correction.user,
        dateString: dateString,
    });

    // Snapshot originals BEFORE touching anything
    if (!keepAuditSnapshot) {
        correction.originalPunchIn = attendance?.punchIn || null;
        correction.originalPunchOut = attendance?.punchOut || null;
        correction.oldStatus = attendance?.status || "absent";
    }

    if (!attendance) {
        attendance = new Attendance({
            user: correction.user,
            date: dayStart,
            dateString: dateString,
            status: "present",
        });
    }

    // ── Patch ONLY the field(s) the employee requested ──────────────────────
    // Never touch the other field — if it already has a value, keep it;
    // if it's empty, leave it empty. No auto-fill whatsoever.
    if ((correction.type === "punch_in" || correction.type === "both" || correction.type === "MPO") && correction.requestedPunchIn) {
        attendance.punchIn = correction.requestedPunchIn;
    }

    if ((correction.type === "punch_out" || correction.type === "both" || correction.type === "MPO") && correction.requestedPunchOut) {
        attendance.punchOut = correction.requestedPunchOut;
    }

    // ── Evaluate Unified Attendance ─────────────────────────────────────────
    if (attendance.punchIn) {
        const { evaluateAttendance, updateShortLeaveBalance } = require("../utils/attendanceEvaluation");
        const evalResult = await evaluateAttendance({
            userId: correction.user,
            attendanceId: attendance._id,
            punchIn: attendance.punchIn,
            punchOut: attendance.punchOut
        });

        if (!attendance.isShortLeave && evalResult.isShortLeave) {
            await updateShortLeaveBalance(correction.user, attendance.punchOut, "deduct");
        } else if (attendance.isShortLeave && !evalResult.isShortLeave) {
            await updateShortLeaveBalance(correction.user, attendance.punchOut, "restore");
        }

        attendance.isLate = evalResult.isLate;
        attendance.isHalfDay = evalResult.isHalfDay;
        attendance.status = evalResult.status;
        attendance.lateMinutes = evalResult.lateMinutes;
        attendance.workHours = evalResult.workHours;
        attendance.overtime = evalResult.overtime;
        attendance.isShortLeave = evalResult.isShortLeave;
        attendance.eightHourPassUsed = evalResult.eightHourPassUsed;
        // Replacing the punch must also replace derived state. Clear a stale
        // half-day reason when the corrected time now evaluates as a full day.
        attendance.halfDayReason = evalResult.halfDayReason || "";

        if (evalResult.mpoFlag) {
            attendance.mpoFlag = true;
            if (!attendance.mpoDetectedAt) attendance.mpoDetectedAt = new Date();
            attendance.mpoResolved = false;
        } else if (attendance.mpoFlag) {
            attendance.mpoFlag = false;
            attendance.mpoResolved = true;
        }

        correction.newStatus = evalResult.status;
    } else {
        attendance.workHours = 0;
    }

    attendance.isOverridden = true;
    attendance.overriddenBy = hrUserId;

    // ── NO auto-fill of punchOut to 7 PM — ever ──────────────────────────────
    // If the employee only requested punch_in, their real punchOut (whenever
    // it happens) stays untouched. If punchOut hasn't happened yet, it stays
    // null until the employee physically punches out.

    await attendance.save();
    return attendance;
};

// ─────────────────────────────────────────────
//  APPLY FOR CORRECTION (Employee)
// ─────────────────────────────────────────────
const applyCorrection_handler = async (req, res) => {
    try {
        const userId = req.user._id;
        const { type, date, requestedPunchIn, requestedPunchOut, reason } = req.body;

        // ── Basic validation ───────────────────────────────────────────
        if (!type || !date || !reason) {
            return res.status(400).json({
                success: false,
                message: "type, date and reason are required",
            });
        }

        if (!["punch_in", "punch_out", "both"].includes(type)) {
            return res.status(400).json({
                success: false,
                message: "type must be punch_in | punch_out | both",
            });
        }

        if ((type === "punch_in" || type === "both") && !requestedPunchIn) {
            return res.status(400).json({
                success: false,
                message: "requestedPunchIn is required for this correction type",
            });
        }

        if ((type === "punch_out" || type === "both") && !requestedPunchOut) {
            return res.status(400).json({
                success: false,
                message: "requestedPunchOut is required for this correction type",
            });
        }

        // Use IST to determine the correction date — avoids UTC midnight shifting the day
        const correctionDateIST = moment.tz(date, "Asia/Kolkata").startOf("day");
        const correctionDate = correctionDateIST.toDate();

        // ── Block future dates ─────────────────────────────────────────
        const todayIST = moment().tz("Asia/Kolkata").startOf("day");
        if (correctionDateIST.isAfter(todayIST)) {
            return res.status(400).json({
                success: false,
                message: "Cannot raise a correction for a future date",
            });
        }

        // ── Block weekends ─────────────────────────────────────────────
        const dayOfWeek = correctionDateIST.day();
        if (dayOfWeek === 0 || dayOfWeek === 6) {
            return res.status(400).json({
                success: false,
                message: "Cannot raise a correction for a weekend — office is closed",
            });
        }

        // ── Block public holidays ──────────────────────────────────────
        const correctionDateEnd = correctionDateIST.clone().endOf("day").toDate();

        const holidayOnDate = await Holiday.findOne({
            date: {
                $gte: correctionDate,
                $lte: correctionDateEnd,
            },
        });

        if (holidayOnDate) {
            return res.status(400).json({
                success: false,
                message: `Cannot raise a correction for a public holiday: ${holidayOnDate.name}`,
            });
        }

        // ── Block approved leave days ──────────────────────────────────
        const leaveOnDate = await Leave.findOne({
            user: userId,
            status: "approved",
            fromDate: { $lte: correctionDate },
            toDate: { $gte: correctionDate },
        });

        if (leaveOnDate) {
            return res.status(400).json({
                success: false,
                message: `Cannot raise a correction — you were on approved ${leaveOnDate.type || "leave"} on this date`,
            });
        }

        // ── Block if punch-in is after punch-out ───────────────────────
        if (requestedPunchIn && requestedPunchOut) {
            if (new Date(requestedPunchIn) >= new Date(requestedPunchOut)) {
                return res.status(400).json({
                    success: false,
                    message: "Punch-in must be before punch-out",
                });
            }
        }

        // ── One pending request per day ────────────────────────────────
        const existing = await AttendanceCorrection.findOne({
            user: userId,
            date: correctionDate,
            status: "pending",
        });

        if (existing) {
            return res.status(400).json({
                success: false,
                message: "You already have a pending correction request for this date",
            });
        }

        // ── Create record ──────────────────────────────────────────────
        const correction = await AttendanceCorrection.create({
            user: userId,
            userName: req.user.name,
            employeeId: req.user.employeeId,
            date: correctionDate,
            type,
            requestedPunchIn: requestedPunchIn ? new Date(requestedPunchIn) : null,
            requestedPunchOut: requestedPunchOut ? new Date(requestedPunchOut) : null,
            reason,
        });

        // ── Notify HR ──────────────────────────────────────────────────
        const io = req.app.get("io");
        await broadcastNotification(
            io,
            ["hr", "manager","superadmin"],
            "Attendance Correction Request 📋",
            `${req.user.name} requested a ${type.replace("_", "-")} correction for ${correctionDate.toDateString()}`,
            "attendance",
            { correctionId: correction._id, userId }
        );

        // Notify active HR and, when assigned, the submitter's active TL.
        void sendRequestEmailToReviewers({
            employeeId: userId,
            sendEmail: notifyAttendanceCorrectionForReview,
            eventName: "Attendance correction",
            details: {
                correctionId: correction._id,
                type: correction.type,
                date: correction.date,
                requestedPunchIn: correction.requestedPunchIn,
                requestedPunchOut: correction.requestedPunchOut,
                reason: correction.reason,
            },
        });

        res.status(201).json({
            success: true,
            message: "Correction request submitted",
            correction,
        });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  GET MY CORRECTIONS (Employee)
// ─────────────────────────────────────────────
const getMyCorrections = async (req, res) => {
    try {
        const { status } = req.query;
        const filter = { user: req.user._id };
        if (status) filter.status = status;

        const corrections = await AttendanceCorrection.find(filter)
            .sort({ createdAt: -1 })
            .lean();

        res.status(200).json({ success: true, count: corrections.length, corrections });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  GET ALL CORRECTIONS (HR / Manager)
// ─────────────────────────────────────────────
const getAllCorrections = async (req, res) => {
    try {
        const { status, page = 1, limit = 10 } = req.query;
        const filter = {};
        if (status) filter.status = status;

        const pageNumber = parseInt(page, 10) || 1;
        const limitNumber = parseInt(limit, 10) || 10;
        const skip = (pageNumber - 1) * limitNumber;

        const total = await AttendanceCorrection.countDocuments(filter);

        const corrections = await AttendanceCorrection.find(filter)
            .populate("user", "name email employeeId department designation")
            .populate("actionBy", "name")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limitNumber);

        res.status(200).json({
            success: true,
            data: corrections,
            total,
            page: pageNumber,
            totalPages: Math.ceil(total / limitNumber)
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  REVIEW CORRECTION (HR — approve or reject)
// ─────────────────────────────────────────────
const reviewCorrection = async (req, res) => {
    try {
        const { id } = req.params;
        const { action, hrRemark } = req.body;
        const io = req.app.get("io");

        if (!["approved", "rejected"].includes(action)) {
            return res.status(400).json({ success: false, message: "action must be approved | rejected" });
        }

        const correction = await AttendanceCorrection.findById(id);
        if (!correction) {
            return res.status(404).json({ success: false, message: "Correction request not found" });
        }

        if (correction.status !== "pending") {
            return res.status(400).json({ success: false, message: "Request already actioned" });
        }

        correction.status = action;
        correction.actionBy = req.user._id;
        correction.actionDate = new Date();
        correction.hrRemark = hrRemark?.trim() || "";

        if (action === "approved") {
            // ── AUTO-APPLY: patch the attendance record ────────────────
            const attendance = await applyCorrection(correction, req.user._id);
            correction.attendanceRef = attendance._id;

            await correction.save();

            // Keep an already-open HR attendance overview in sync with the
            // newly evaluated punch and status.
            io?.to("hr_room").emit("attendance:corrected", {
                userId: correction.user,
                attendanceId: attendance._id,
                date: attendance.dateString,
                punchIn: attendance.punchIn,
                punchOut: attendance.punchOut,
                status: attendance.status,
                isHalfDay: attendance.isHalfDay,
                isLate: attendance.isLate,
            });

            // Notify employee: approved
            await createNotification(
                io,
                correction.user,
                "Attendance Corrected ✅",
                `Your attendance for ${new Date(correction.date).toDateString()} has been corrected by HR`,
                "attendance",
                { correctionId: correction._id, attendanceId: attendance._id }
            );

            res.status(200).json({
                success: true,
                message: "Correction approved and attendance updated",
                correction,
                attendance,
            });

        } else {
            // ── REJECTED ───────────────────────────────────────────────
            await correction.save();

            await createNotification(
                io,
                correction.user,
                "Correction Request Rejected ❌",
                `Your attendance correction for ${new Date(correction.date).toDateString()} was not approved. ${hrRemark ? `Reason: ${hrRemark}` : "Contact HR for details."}`,
                "attendance",
                { correctionId: correction._id }
            );

            res.status(200).json({
                success: true,
                message: "Correction rejected",
                correction,
            });
        }

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  DELETE CORRECTION REQUEST
//  Employee can delete their own pending request
//  HR can delete any request
// ─────────────────────────────────────────────
const deleteCorrection = async (req, res) => {
    try {
        const { id } = req.params;

        const correction = await AttendanceCorrection.findById(id);
        if (!correction) {
            return res.status(404).json({ success: false, message: "Not found" });
        }

        const isOwner = correction.user.toString() === req.user._id.toString();
        const isHR = ["hr", "manager", "superadmin"].includes(req.user.role);

        if (!isOwner && !isHR) {
            return res.status(403).json({ success: false, message: "Not allowed" });
        }

        if (isOwner && !isHR && correction.status !== "pending") {
            return res.status(400).json({
                success: false,
                message: "Only pending requests can be withdrawn",
            });
        }

        await AttendanceCorrection.findByIdAndDelete(id);

        res.status(200).json({ success: true, message: "Correction request deleted" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  STATS (HR dashboard widget)
// ─────────────────────────────────────────────
const getCorrectionStats = async (req, res) => {
    try {
        const [pending, approved, rejected] = await Promise.all([
            AttendanceCorrection.countDocuments({ status: "pending" }),
            AttendanceCorrection.countDocuments({ status: "approved" }),
            AttendanceCorrection.countDocuments({ status: "rejected" }),
        ]);

        res.status(200).json({
            success: true,
            stats: { pending, approved, rejected, total: pending + approved + rejected },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// HR may fill only a missing punch for an employee/TL during the last five
// calendar days. This deliberately records the manual change as a correction.
const getRecentMissingPunches = async (req, res) => {
    try {
        const nowIST = moment().tz("Asia/Kolkata");
        const today = nowIST.clone().startOf("day");
        const days = Array.from({ length: 5 }, (_, offset) => today.clone().subtract(offset, "days"));
        const workingDays = days.filter(day => day.day() !== 0 && day.day() !== 6);
        const dateStrings = workingDays.map(day => day.format("YYYY-MM-DD"));
        if (!dateStrings.length) return res.json({ success: true, punches: [] });

        const employees = await User.find({ role: { $in: ["employee", "tl"] }, status: "active" })
            .select("name employeeId role department designation joiningDate createdAt relievingDate exitDate shift")
            .lean();
        if (!employees.length) return res.json({ success: true, punches: [] });
        const employeeIds = employees.map(employee => employee._id);
        const [attendanceRecords, holidays, leaves, pendingCorrections] = await Promise.all([
            Attendance.find({ user: { $in: employeeIds }, dateString: { $in: dateStrings } }).lean(),
            Holiday.find({ date: { $gte: workingDays.at(-1).clone().startOf("day").toDate(), $lte: today.clone().endOf("day").toDate() } }).lean(),
            Leave.find({ user: { $in: employeeIds }, status: "approved", fromDate: { $lte: today.clone().endOf("day").toDate() }, toDate: { $gte: workingDays.at(-1).clone().startOf("day").toDate() } }).lean(),
            AttendanceCorrection.find({ user: { $in: employeeIds }, status: "pending", date: { $gte: workingDays.at(-1).clone().startOf("day").toDate(), $lte: today.clone().endOf("day").toDate() } }).select("user date type").lean(),
        ]);

        const attendanceByKey = new Map(attendanceRecords.map(record => [`${record.user}:${record.dateString}`, record]));
        const holidayDates = new Set(holidays.map(holiday => moment(holiday.date).tz("Asia/Kolkata").format("YYYY-MM-DD")));
        const pendingByKey = new Set(pendingCorrections.map(correction =>
            `${correction.user}:${moment(correction.date).tz("Asia/Kolkata").format("YYYY-MM-DD")}`
        ));
        const punches = [];

        for (const day of workingDays) {
            const dateString = day.format("YYYY-MM-DD");
            if (holidayDates.has(dateString)) continue;
            const isToday = dateString === today.format("YYYY-MM-DD");

            for (const employee of employees) {
                const employmentStart = moment(employee.joiningDate || employee.createdAt).tz("Asia/Kolkata").startOf("day");
                const employmentEndValue = employee.relievingDate || employee.exitDate;
                if (day.isBefore(employmentStart, "day") || (employmentEndValue && day.isAfter(moment(employmentEndValue).tz("Asia/Kolkata"), "day"))) continue;

                const record = attendanceByKey.get(`${employee._id}:${dateString}`);
                const leave = leaves.find(item =>
                    item.user.toString() === employee._id.toString() &&
                    moment(item.fromDate).tz("Asia/Kolkata").startOf("day").isSameOrBefore(day, "day") &&
                    moment(item.toDate).tz("Asia/Kolkata").startOf("day").isSameOrAfter(day, "day")
                );
                const halfDayLeave = leave && (leave.duration === "half-day" || leave.totalDays === 0.5 || leave.halfDay === true);
                if (leave && !halfDayLeave) continue;
                if (pendingByKey.has(`${employee._id}:${dateString}`)) continue;

                const missingField = getMissingPunchAction(record);
                if (!missingField) continue;

                if (isToday) {
                    const { shiftEnd, lateTrigger } = require("../utils/attendanceEvaluation").getShiftConfig(employee.shift);
                    const currentMinutes = nowIST.hour() * 60 + nowIST.minute();
                    const eligibleAfter = missingField === "punch_in" ? lateTrigger : shiftEnd + 10;
                    if (currentMinutes < eligibleAfter) continue;
                }

                punches.push({
                    userId: employee._id,
                    name: employee.name,
                    employeeId: employee.employeeId,
                    role: employee.role,
                    department: employee.department,
                    designation: employee.designation,
                    date: dateString,
                    action: missingField,
                    punchIn: record?.punchIn || null,
                    punchOut: record?.punchOut || null,
                });
            }
        }

        res.json({ success: true, punches });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const recordMissingPunchForEmployee = async (req, res) => {
    let correction;
    let punchReserved = false;
    try {
        const { userId, date, action, time, reason } = req.body || {};
        if (!userId || !/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !["punch_in", "punch_out"].includes(action) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || "")) {
            return res.status(400).json({ success: false, message: "Employee, date, missing punch type and valid time are required." });
        }
        const trimmedReason = String(reason || "").trim();
        if (trimmedReason.length < 5 || trimmedReason.length > 300) {
            return res.status(400).json({ success: false, message: "Enter an audit reason between 5 and 300 characters." });
        }

        const day = moment.tz(date, "YYYY-MM-DD", true, "Asia/Kolkata");
        const today = moment().tz("Asia/Kolkata").startOf("day");
        if (!day.isValid() || day.isAfter(today, "day") || day.isBefore(today.clone().subtract(4, "days"), "day")) {
            return res.status(400).json({ success: false, message: "HR can update punches only for today and the previous four calendar days." });
        }
        if (day.day() === 0 || day.day() === 6) return res.status(400).json({ success: false, message: "Punches cannot be added on weekends." });

        const [employee, holiday, attendance, pendingCorrection] = await Promise.all([
            User.findOne({ _id: userId, role: { $in: ["employee", "tl"] }, status: "active" })
                .select("name employeeId joiningDate createdAt relievingDate exitDate shift")
                .lean(),
            Holiday.findOne({ date: { $gte: day.clone().startOf("day").toDate(), $lte: day.clone().endOf("day").toDate() } }).lean(),
            Attendance.findOne({ user: userId, dateString: date }),
            AttendanceCorrection.findOne({ user: userId, date: day.clone().startOf("day").toDate(), status: "pending" }).lean(),
        ]);
        if (!employee) return res.status(404).json({ success: false, message: "Active employee or Team Leader not found." });
        if (holiday) return res.status(400).json({ success: false, message: "This date is an office holiday." });
        if (pendingCorrection) return res.status(409).json({ success: false, message: "Resolve the employee's pending attendance correction first." });
        if (day.isBefore(moment(employee.joiningDate || employee.createdAt).tz("Asia/Kolkata").startOf("day"), "day") ||
            ((employee.relievingDate || employee.exitDate) && day.isAfter(moment(employee.relievingDate || employee.exitDate).tz("Asia/Kolkata"), "day"))) {
            return res.status(400).json({ success: false, message: "The employee was not employed on this date." });
        }
        const leave = await Leave.findOne({ user: userId, status: "approved", fromDate: { $lte: day.clone().endOf("day").toDate() }, toDate: { $gte: day.clone().startOf("day").toDate() } }).lean();
        if (leave && !(leave.duration === "half-day" || leave.totalDays === 0.5 || leave.halfDay === true)) {
            return res.status(400).json({ success: false, message: "No attendance punch is required for an approved full-day leave." });
        }

        const punchAt = moment.tz(`${date} ${time}`, "YYYY-MM-DD HH:mm", "Asia/Kolkata");
        if (punchAt.isAfter(moment())) return res.status(400).json({ success: false, message: "Punch time cannot be in the future." });
        if (action === "punch_in" && attendance?.punchIn) return res.status(409).json({ success: false, message: "Punch-in already exists; HR cannot overwrite it here." });
        if (action === "punch_out" && !attendance?.punchIn) return res.status(409).json({ success: false, message: "Punch-in must exist before HR can add punch-out." });
        if (action === "punch_out" && attendance?.punchOut) return res.status(409).json({ success: false, message: "Punch-out already exists; completed punches cannot be changed here." });
        if (action === "punch_out" && punchAt.isSameOrBefore(attendance.punchIn)) return res.status(400).json({ success: false, message: "Punch-out must be after the recorded punch-in." });

        correction = await AttendanceCorrection.create({
            user: employee._id,
            userName: employee.name,
            employeeId: employee.employeeId,
            date: day.clone().startOf("day").toDate(),
            type: action,
            requestedPunchIn: action === "punch_in" ? punchAt.toDate() : null,
            requestedPunchOut: action === "punch_out" ? punchAt.toDate() : null,
            reason: "HR manual missing-punch entry",
            status: "pending",
            hrRemark: trimmedReason,
            originalPunchIn: attendance?.punchIn || null,
            originalPunchOut: attendance?.punchOut || null,
            oldStatus: attendance?.status || "absent",
        });

        const dayStart = day.clone().startOf("day").toDate();
        const attendanceDoc = action === "punch_in"
            ? await Attendance.findOneAndUpdate(
                { user: employee._id, dateString: date, punchIn: null },
                { $setOnInsert: { user: employee._id, date: dayStart, dateString: date, status: "present" }, $set: { punchIn: punchAt.toDate() } },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            )
            : await Attendance.findOneAndUpdate(
                { _id: attendance._id, punchIn: { $ne: null }, punchOut: null },
                { $set: { punchOut: punchAt.toDate() } },
                { new: true }
            );
        if (!attendanceDoc) {
            correction.status = "cancelled";
            correction.rejectionReason = "Punch had already been recorded by another action.";
            await correction.save();
            return res.status(409).json({ success: false, message: "Attendance changed while saving. Refresh and review the latest record." });
        }
        punchReserved = true;
        const updatedAttendance = await applyCorrection(correction, req.user._id, { keepAuditSnapshot: true });
        correction.status = "approved";
        correction.actionBy = req.user._id;
        correction.actionDate = new Date();
        correction.newStatus = updatedAttendance.status;
        correction.attendanceRef = updatedAttendance._id;
        await correction.save();

        const io = req.app.get("io");
        io?.to("hr_room").emit("attendance:corrected", {
            userId: employee._id,
            attendanceId: updatedAttendance._id,
            date: updatedAttendance.dateString,
            punchIn: updatedAttendance.punchIn,
            punchOut: updatedAttendance.punchOut,
            status: updatedAttendance.status,
            isHalfDay: updatedAttendance.isHalfDay,
            isLate: updatedAttendance.isLate,
        });
        res.json({ success: true, message: "Missing punch recorded and attendance recalculated.", attendance: updatedAttendance, correction });
    } catch (error) {
        if (correction && correction.status === "pending" && !punchReserved) {
            correction.status = "cancelled";
            correction.rejectionReason = "Manual punch operation failed; no completion was recorded.";
            await correction.save().catch(() => {});
        }
        if (error.code === 11000) return res.status(409).json({ success: false, message: "Attendance already changed. Refresh and review the latest record." });
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    applyCorrection: applyCorrection_handler,
    getMyCorrections,
    getAllCorrections,
    reviewCorrection,
    deleteCorrection,
    getCorrectionStats,
    getRecentMissingPunches,
    recordMissingPunchForEmployee,
};
