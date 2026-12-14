const express = require("express");
const router = express.Router();

const protect = require("../middleware/auth.middleware");
const allowRoles = require("../middleware/role.middleware");
const rateLimit = require("express-rate-limit");

const {
    generatePayroll,
    getAllPayrolls,
    markAsPaid,
    bulkMarkPaid,
    deletePayroll,
    getMyPayrolls,
    getPayroll,
    getPayrollStats,
    getSalaryPreview,
    verifyPayslipPdfPassword,
    releasePayroll,
    bulkRecalculatePayroll,
    getLeavePassOptions,
    passUnpaidLeave
} = require("../controllers/payroll.controller");

const payslipPasswordLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many password attempts. Try again later." },
});

// ── Employee ─────────────────────────────────────────────
// Employee views own paid payslips
router.get(
    "/my",
    protect,
    allowRoles("employee", "tl", "manager", "hr", "superadmin"),
    getMyPayrolls
);

// ── HR / SuperAdmin ───────────────────────────────────────
// Summary stats for dashboard
router.get(
    "/stats",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    getPayrollStats
);

router.get(
    "/preview",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    getSalaryPreview
);

// List all payrolls (with optional month/year/status filter)
router.get(
    "/all",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    getAllPayrolls
);

// Generate payroll for one or all employees
router.post(
    "/generate",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    generatePayroll
);

router.put(
    "/bulk-mark-paid",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    bulkMarkPaid
);

// Mark single payroll as paid
router.put(
    "/:id/mark-paid",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    markAsPaid
);

router.post(
    "/:id/verify-pdf-password",
    protect,
    allowRoles("employee", "tl", "manager", "hr", "superadmin"),
    payslipPasswordLimiter,
    verifyPayslipPdfPassword
);


router.put(
    "/bulk-recalculate",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    bulkRecalculatePayroll
);

router.get(
    "/:id/leave-pass-options",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    getLeavePassOptions
);

router.post(
    "/:id/pass-unpaid-leave",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    passUnpaidLeave
);

// Delete draft payroll
router.delete(
    "/:id",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    deletePayroll
);

// Get single payroll (HR or owner)
router.get(
    "/:id",
    protect,
    allowRoles("employee", "tl", "manager", "hr", "superadmin"),
    getPayroll
);

router.put(
    "/:id/release",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    releasePayroll
);

module.exports = router;
