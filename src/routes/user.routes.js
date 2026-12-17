const express = require("express");
const router = express.Router();

const protect = require("../middleware/auth.middleware");
const allowRoles = require("../middleware/role.middleware");
const { serveOwnedEmployeeDocument } = require("../utils/privateFiles");
const { requireManageableUser } = require("../utils/accountAccess");
const {
    uploadAvatar: uploadAvatarMiddleware,
    uploadDocuments: uploadDocumentsMiddleware,
} = require("../middleware/upload.middleware");

const {
    createUserByHR,
    getUserList,
    getAllUsers,
    getSingleUser,
    updateUser,
    deleteUser,
    updateMyProfile,
    requestMyPasswordChange,
    verifyMyPasswordChange,
    uploadAvatar,
    updateUserStatus,
    getGovernmentId,
    updateGovernmentId,
    getBankDetails,
    updateBankDetails,
    getAllTLs,
    assignTeamToTL,
    getEmployeesByTL,
    unassignEmployeeFromTL,
    getSalesUsers,
    uploadEmployeeDocument,
    getEmployeeDocuments,
    verifyEmployeeDocument,
    updateEmployeeShift,
    bulkUpdateShift,
    getLeaveBalance,
    manageShiftReminder,
    getArchivedEmployees,
    getTerminatedEmployees,
    getEmployeeHistory
} = require("../controllers/user.controller");


const {
    recordSalaryIncrement,
    getSalaryHistory,
    getIncrementStats,
} = require("../controllers/salaryHistory.controller");


// ─── Me routes (must be before /:id to avoid "me" being treated as an id) ────
router.post("/me/avatar", protect, uploadAvatarMiddleware.single("avatar"), uploadAvatar);
router.put("/me/profile", protect, updateMyProfile);
const passwordChangeLimiter = require("express-rate-limit")({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: "Too many password-change verification attempts. Try again later." },
});
router.put("/me/password", protect, passwordChangeLimiter, requestMyPasswordChange);
router.post("/me/password/verify", protect, passwordChangeLimiter, verifyMyPasswordChange);
router.get("/me/government-id", protect, getGovernmentId);
router.put("/me/government-id", protect, updateGovernmentId);
router.get("/me/bank-details", protect, getBankDetails);
router.put("/me/bank-details", protect, updateBankDetails);
// Shift reminder email preference
router.put(
    "/me/preferences",
    protect,
    allowRoles("hr", "manager", "tl", "employee", "superadmin"),
    manageShiftReminder
)

router.get("/me/documents", protect, getEmployeeDocuments);
router.get("/me/documents/:type/content", protect, serveOwnedEmployeeDocument);
router.get("/me/documents/other/:otherId/content", protect, (req, res, next) => {
    req.params.type = "other";
    next();
}, serveOwnedEmployeeDocument);
router.post(
    "/me/documents/:type",
    protect,
    uploadDocumentsMiddleware.single("document"),
    uploadEmployeeDocument
);




router.get("/archived", protect, allowRoles("hr", "manager", "superadmin"), getArchivedEmployees);
router.get("/terminated", protect, allowRoles("hr", "manager", "superadmin"), getTerminatedEmployees);
router.get("/:id/history", protect, allowRoles("hr", "manager", "tl", "superadmin"), getEmployeeHistory);



// ─── Static named routes (must be before /:id) ───────────────────────────────
router.get("/tls", protect, allowRoles("hr", "manager", "superadmin"), getAllTLs);
router.patch("/assign-team", protect, allowRoles("hr", "manager", "superadmin"), assignTeamToTL);
router.patch("/unassign-employee", protect, allowRoles("hr", "manager", "superadmin"), unassignEmployeeFromTL);
router.get("/tl/:tlId/employees", protect, allowRoles("hr", "manager", "superadmin"), getEmployeesByTL);
router.put("/bulk-shift", protect, allowRoles("hr", "manager", "superadmin"), bulkUpdateShift);


// ─── Admin / HR ───────────────────────────────────────────────────────────────
router.post(
    "/create",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    createUserByHR
);

router.put(
    "/update/:id",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    updateUser
);

router.delete(
    "/delete/:id",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    deleteUser
);

router.put(
    "/update-status/:id",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    updateUserStatus
);


// ─── Sensitive fields (HR / superadmin only) ──────────────────────────────────
router.get(
    "/:id/government-id",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    getGovernmentId
);

router.put(
    "/:id/government-id",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    updateGovernmentId
);

router.get(
    "/:id/bank-details",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    getBankDetails
);

router.put(
    "/:id/bank-details",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    updateBankDetails
);


router.get(
    "/:id/documents",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    getEmployeeDocuments
);
router.post(
    "/:id/documents/:type",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    uploadDocumentsMiddleware.single("document"),
    uploadEmployeeDocument
);

// verify a specific "other" doc by its _id
router.put(
    "/:id/documents/other/:otherId/verify",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    verifyEmployeeDocument
);

router.put(
    "/:id/documents/:type/verify",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    verifyEmployeeDocument
);


// ─── Shift routes ─────────────────────────────────────────────────────────────
router.put(
    "/:id/shift",
    protect,
    allowRoles("hr", "manager", "superadmin"),
    requireManageableUser(),
    updateEmployeeShift
);



router.get(
    "/sales-users",
    protect,
    allowRoles("manager", "superadmin"),
    getSalesUsers
);


// ─── General user routes ──────────────────────────────────────────────────────
router.get(
    "/",
    protect,
    allowRoles("hr", "tl", "manager", "superadmin"),
    getAllUsers
);

router.get("/list", protect, allowRoles("hr", "manager","superadmin"), getUserList);

router.get(
    "/:id",
    protect,
    allowRoles("hr", "manager", "tl", "superadmin"),
    getSingleUser
);


router.get(
    "/:id/leave-balance",
    protect,
    allowRoles("hr", "manager", "tl", "superadmin"),
    getLeaveBalance
)


router.post("/:id/salary-increment", protect, allowRoles("hr", "manager", "superadmin"), requireManageableUser(), recordSalaryIncrement);
router.get("/:id/salary-history", protect, allowRoles("hr", "manager", "superadmin"), requireManageableUser(), getSalaryHistory);
router.get("/:id/increment-stats", protect, allowRoles("hr", "manager", "superadmin"), requireManageableUser(), getIncrementStats);

module.exports = router;
