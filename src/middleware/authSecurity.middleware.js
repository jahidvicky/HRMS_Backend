const crypto = require("crypto");
const moment = require("moment-timezone");
const AuthAttempt = require("../models/authAttempt.model");

const RESET_LIMIT = 5;
const LOGIN_LIMIT = 5;
const LOGIN_WINDOW = 30 * 60 * 1000;

// Normalize email before generating counter keys
const normalizeEmail = (value) => {
    return typeof value === "string"
        ? value.trim().toLowerCase()
        : "";
};

const isValidEmail = (email) => {
    return (
        email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    );
};

// Avoid storing plain email in security counters
const hashValue = (value) => {
    return crypto
        .createHmac("sha256", process.env.JWT_SECRET)
        .update(value)
        .digest("hex");
};

// Atomically reserve an attempt
const consumeAttempt = async (key, limit, expiresAt) => {
    try {
        await AuthAttempt.updateOne(
            { _id: key },
            {
                $setOnInsert: {
                    attempts: 0,
                    expiresAt,
                },
            },
            { upsert: true }
        );
    } catch (error) {
        if (error.code !== 11000) {
            throw error;
        }
    }

    return AuthAttempt.findOneAndUpdate(
        {
            _id: key,
            attempts: { $lt: limit },
        },
        {
            $inc: {
                attempts: 1,
            },
        },
        {
            new: true,
        }
    );
};

const sendLimitResponse = (
    res,
    limit,
    resetAt,
    message
) => {
    const retryAfter = Math.max(
        1,
        Math.ceil(
            (resetAt.getTime() - Date.now()) / 1000
        )
    );

    res.setHeader(
        "Retry-After",
        String(retryAfter)
    );

    return res.status(429).json({
        success: false,
        message,
        attemptsUsed: limit,
        attemptsRemaining: 0,
        resetAt,
        retryAfter,
    });
};

// ─────────────────────────────────────
// PASSWORD RESET: 5 REQUESTS PER IST DAY
// ─────────────────────────────────────

const passwordResetLimit = async (req, res, next) => {
    try {
        const email = normalizeEmail(req.body?.email);

        if (!isValidEmail(email)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address.",
            });
        }

        // Backend server time only
        const now = moment.tz("Asia/Kolkata");

        const day = now.format("YYYY-MM-DD");

        const resetAt = now
            .clone()
            .add(1, "day")
            .startOf("day")
            .toDate();

        const key =
            `reset:${hashValue(email)}:${day}`;

        const record = await consumeAttempt(
            key,
            RESET_LIMIT,
            resetAt
        );

        if (!record) {
            return sendLimitResponse(
                res,
                RESET_LIMIT,
                resetAt,
                "Daily password reset limit reached. Try again tomorrow or contact HR."
            );
        }

        req.body.email = email;

        req.resetAttemptInfo = {
            attemptsUsed: record.attempts,
            attemptsRemaining:
                RESET_LIMIT - record.attempts,
            resetAt,
        };

        next();

    } catch (error) {
        console.error(
            "Password reset security error:",
            error.message
        );

        return res.status(503).json({
            success: false,
            message:
                "Security service temporarily unavailable.",
        });
    }
};

// ─────────────────────────────────────
// LOGIN: 5 ATTEMPTS PER 30-MINUTE WINDOW
// ─────────────────────────────────────

const loginAttemptLimit = async (req, res, next) => {
    try {
        const email = normalizeEmail(req.body?.email);
        const password = req.body?.password;

        if (
            !isValidEmail(email) ||
            typeof password !== "string" ||
            !password ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid email or password.",
            });
        }

        // Backend server time only
        const now = Date.now();

        const windowId = Math.floor(
            now / LOGIN_WINDOW
        );

        const resetAt = new Date(
            (windowId + 1) * LOGIN_WINDOW
        );

        const key =
            `login:${hashValue(email)}:${windowId}`;

        const record = await consumeAttempt(
            key,
            LOGIN_LIMIT,
            resetAt
        );

        if (!record) {
            return sendLimitResponse(
                res,
                LOGIN_LIMIT,
                resetAt,
                "Too many login attempts. Please try again later."
            );
        }

        req.body.email = email;

        req.loginAttemptKey = key;

        req.loginAttemptInfo = {
            attemptsUsed: record.attempts,
            attemptsRemaining:
                LOGIN_LIMIT - record.attempts,
            resetAt,
        };

        next();

    } catch (error) {
        console.error(
            "Login security error:",
            error.message
        );

        return res.status(503).json({
            success: false,
            message:
                "Security service temporarily unavailable.",
        });
    }
};

module.exports = {
    passwordResetLimit,
    loginAttemptLimit,
};