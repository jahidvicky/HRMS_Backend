const DailyReport = require("../models/dailyReports.model");
const fs = require("fs");
const path = require("path");
const { makePrivateFileUrl } = require("../utils/privateFiles");
const { canUpdateReportStatus } = require("../utils/securityRules");

const secureReport = (report, userId) => {
    const result = report?.toObject ? report.toObject() : { ...report };
    if (result.file) result.file = makePrivateFileUrl(userId, result.file, "daily-reports");
    return result;
};

// ─────────────────────────────────────────────
// @desc    Create / Submit a daily report
// @route   POST /api/daily-report
// @access  Private (Employee)
// ─────────────────────────────────────────────
const createDailyReport = async (req, res) => {
    try {
        const { task_name, day, message } = req.body;

        if (!task_name || !day) {
            return res.status(400).json({
                success: false,
                message: "task_name and day are required fields.",
            });
        }

        const reportData = {
            task_name,
            day,
            status: "pending",
            message: message || "",
            file: req.file ? req.file.path : "",
            user: req.user._id,
        };

        const report = await DailyReport.create(reportData);

        return res.status(201).json({
            success: true,
            message: "Daily report submitted successfully.",
            data: secureReport(report, req.user._id),
        });
    } catch (error) {
        console.error("createDailyReport error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
            error: error.message,
        });
    }
};

// ─────────────────────────────────────────────
// @desc    Get all daily reports (admin / self)
// @route   GET /api/daily-report
// @access  Private
// ─────────────────────────────────────────────
const getAllDailyReports = async (req, res) => {
    try {
        // Strictly scope to the authenticated user — never expose other users' reports
        const filter = { user: req.user._id };

        if (req.query.status) filter.status = req.query.status;
        if (req.query.day) filter.day = req.query.day;
        if (req.query.date) {
            const start = new Date(req.query.date);
            const end = new Date(req.query.date);
            end.setHours(23, 59, 59, 999);
            filter.createdAt = { $gte: start, $lte: end };
        }

        const reports = await DailyReport.find(filter).sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: reports.length,
            data: reports.map((report) => secureReport(report, req.user._id)),
        });
    } catch (error) {
        console.error("getAllDailyReports error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
            error: error.message,
        });
    }
};

// ─────────────────────────────────────────────
// @desc    Get a single daily report by ID
// @route   GET /api/daily-report/:id
// @access  Private
// ─────────────────────────────────────────────
const getDailyReportById = async (req, res) => {
    try {
        const report = await DailyReport.findById(req.params.id);

        if (!report) {
            return res.status(404).json({
                success: false,
                message: "Report not found.",
            });
        }

        // Prevent one employee from reading another's report by guessing an ID
        if (report.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({
                success: false,
                message: "Not authorized to view this report.",
            });
        }

        return res.status(200).json({
            success: true,
            data: secureReport(report, req.user._id),
        });
    } catch (error) {
        console.error("getDailyReportById error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
            error: error.message,
        });
    }
};

// ─────────────────────────────────────────────
// @desc    Update a daily report
// @route   PUT /api/daily-report/:id
// @access  Private (Employee - own report)
// ─────────────────────────────────────────────
const updateDailyReport = async (req, res) => {
    try {
        const report = await DailyReport.findById(req.params.id);

        if (!report) {
            return res.status(404).json({ success: false, message: "Report not found." });
        }

        if (report.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Not authorized to edit this report." });
        }

        const { task_name, day, message } = req.body;

        // If a new file is uploaded, delete the old one from disk
        if (req.file) {
            if (report.file && fs.existsSync(report.file)) {
                fs.unlinkSync(report.file);
            }
            report.file = req.file.path;
        }

        if (task_name !== undefined) report.task_name = task_name;
        if (day !== undefined) report.day = day;
        if (message !== undefined) report.message = message;

        const updatedReport = await report.save();

        return res.status(200).json({
            success: true,
            message: "Daily report updated successfully.",
            data: secureReport(updatedReport, req.user._id),
        });
    } catch (error) {
        console.error("updateDailyReport error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
            error: error.message,
        });
    }
};


// ─────────────────────────────────────────────
// @desc    Update only the status of a report
// @route   PATCH /api/daily-report/:id/status
// @access  Private (Admin)
// ─────────────────────────────────────────────
const updateReportStatus = async (req, res) => {
    try {
        if (!canUpdateReportStatus(req.user)) {
            return res.status(403).json({ success: false, message: "Only HR or management may update report status." });
        }
        const { status } = req.body;

        if (!["pending", "completed"].includes(status)) {
            return res.status(400).json({
                success: false,
                message: "Status must be 'pending' or 'completed'.",
            });
        }

        const report = await DailyReport.findById(req.params.id);

        if (!report) {
            return res.status(404).json({
                success: false,
                message: "Report not found.",
            });
        }

        report.status = status;
        await report.save();

        return res.status(200).json({
            success: true,
            message: `Report status updated to '${status}'.`,
            data: secureReport(report, req.user._id),
        });
    } catch (error) {
        console.error("updateReportStatus error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
            error: error.message,
        });
    }
};

// ─────────────────────────────────────────────
// @desc    Mark a daily report as "sent"
// @route   PATCH /api/daily-report/:id/send
// @access  Private (Employee - own report)
// ─────────────────────────────────────────────
const sendDailyReport = async (req, res) => {
    try {
        const report = await DailyReport.findById(req.params.id);

        if (!report) {
            return res.status(404).json({
                success: false,
                message: "Report not found.",
            });
        }

        if (report.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Not authorized to send this report." });
        }

        if (report.sent) {
            return res.status(400).json({
                success: false,
                message: "Report has already been sent.",
            });
        }

        report.sent = true;
        const updatedReport = await report.save();

        return res.status(200).json({
            success: true,
            message: "Report sent successfully.",
            data: secureReport(updatedReport, req.user._id),
        });
    } catch (error) {
        console.error("sendDailyReport error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
            error: error.message,
        });
    }
};



const getEmployeeDailyReports = async (req, res) => {
    try {
        const User = require("../models/user.model");

        // Get all users who are employees (company-wide, no team filter)
        const employees = await User.find({ role: "employee" }).select("_id");

        const employeeIds = employees.map((e) => e._id);

        const filter = { user: { $in: employeeIds }, sent: true }; // ← only sent reports
        if (req.query.status) filter.status = req.query.status;
        if (req.query.day) filter.day = req.query.day;

        const reports = await DailyReport.find(filter)
            .populate("user", "name employeeId designation department avatar")
            .sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: reports.length,
            data: reports.map((report) => secureReport(report, req.user._id)),
        });
    } catch (error) {
        console.error("getEmployeeDailyReports error:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error.",
            error: error.message,
        });
    }
};

module.exports = {
    createDailyReport,
    getAllDailyReports,
    getDailyReportById,
    updateDailyReport,
    updateReportStatus,
    sendDailyReport,
    getEmployeeDailyReports,
};
