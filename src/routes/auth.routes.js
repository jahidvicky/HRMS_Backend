const express = require("express");
const router = express.Router();

const {
    login,
    getMe,
    getSessions,
    logoutSession,
    logoutAllSessions,
    requestPasswordReset,
    completePasswordReset,
} = require("../controllers/auth.controller");

const protect = require("../middleware/auth.middleware");

const {
    passwordResetLimit,
    loginAttemptLimit,
} = require("../middleware/authSecurity.middleware");

// Public authentication routes

router.post(
    "/login",
    loginAttemptLimit,
    login
);

router.post(
    "/password-reset/request",
    passwordResetLimit,
    requestPasswordReset
);

router.post(
    "/password-reset/complete",
    completePasswordReset
);

// Protected authentication routes

router.get("/me", protect, getMe);

router.get("/sessions", protect, getSessions);

router.delete(
    "/sessions/:sessionId",
    protect,
    logoutSession
);

router.post(
    "/sessions/logout-all",
    protect,
    logoutAllSessions
);

module.exports = router;