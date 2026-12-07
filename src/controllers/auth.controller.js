const User = require("../models/user.model");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { v4: uuidv4 } = require("uuid");
const crypto = require("crypto");
const AuthAttempt = require("../models/authAttempt.model");

const {
    notifyPasswordReset,
    notifyPasswordChanged
} = require("../services/emailNotify");

// Match the existing app.js environment configuration
const isProd = process.env.NODE_ENV === "production";

const FRONTEND_URL = isProd
    ? "https://wwlhrms.digitalwebguider.com"
    : "http://localhost:5173";

// Used to reduce timing differences for unknown accounts
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(
    crypto.randomBytes(32).toString("hex"),
    10
);

// ─────────────────────────────────────────────
//  PARSE DEVICE INFO FROM USER-AGENT
// ─────────────────────────────────────────────
const parseDeviceInfo = (userAgent = "") => {
    if (!userAgent) return "Unknown Device";
    if (/mobile/i.test(userAgent)) {
        if (/android/i.test(userAgent)) return "Android Mobile";
        if (/iphone/i.test(userAgent)) return "iPhone";
        return "Mobile Device";
    }
    if (/ipad/i.test(userAgent)) return "iPad";
    if (/windows/i.test(userAgent)) return "Windows PC";
    if (/macintosh|mac os/i.test(userAgent)) return "Mac";
    if (/linux/i.test(userAgent)) return "Linux PC";
    return "Desktop Browser";
};

// Returns { browser, browserVersion, os, osVersion, deviceType, engine }
const parseUserAgentDetails = (userAgent = "") => {
    if (!userAgent) return {};

    // ── Browser + version ──
    let browser = "Unknown Browser";
    let browserVersion = "";

    if (/Edg\//i.test(userAgent)) {
        browser = "Edge";
        browserVersion = (userAgent.match(/Edg\/([\d.]+)/) || [])[1] || "";
    } else if (/OPR\//i.test(userAgent) || /Opera/i.test(userAgent)) {
        browser = "Opera";
        browserVersion = (userAgent.match(/(?:OPR|Opera)\/([\d.]+)/) || [])[1] || "";
    } else if (/Firefox\//i.test(userAgent)) {
        browser = "Firefox";
        browserVersion = (userAgent.match(/Firefox\/([\d.]+)/) || [])[1] || "";
    } else if (/SamsungBrowser\//i.test(userAgent)) {
        browser = "Samsung Browser";
        browserVersion = (userAgent.match(/SamsungBrowser\/([\d.]+)/) || [])[1] || "";
    } else if (/Chrome\//i.test(userAgent) && !/Chromium/i.test(userAgent)) {
        browser = "Chrome";
        browserVersion = (userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || "";
    } else if (/Safari\//i.test(userAgent)) {
        browser = "Safari";
        browserVersion = (userAgent.match(/Version\/([\d.]+)/) || [])[1] || "";
    }

    // ── OS + version ──
    let os = "Unknown OS";
    let osVersion = "";

    if (/Windows NT/i.test(userAgent)) {
        os = "Windows";
        const ntMap = {
            "10.0": "11/10", "6.3": "8.1", "6.2": "8",
            "6.1": "7", "6.0": "Vista", "5.1": "XP",
        };
        const ntVer = (userAgent.match(/Windows NT ([\d.]+)/) || [])[1] || "";
        osVersion = ntMap[ntVer] || ntVer;
    } else if (/Android/i.test(userAgent)) {
        os = "Android";
        osVersion = (userAgent.match(/Android ([\d.]+)/) || [])[1] || "";
    } else if (/iPhone OS/i.test(userAgent)) {
        os = "iOS";
        osVersion = ((userAgent.match(/iPhone OS ([\d_]+)/) || [])[1] || "").replace(/_/g, ".");
    } else if (/iPad.*OS/i.test(userAgent)) {
        os = "iPadOS";
        osVersion = ((userAgent.match(/OS ([\d_]+)/) || [])[1] || "").replace(/_/g, ".");
    } else if (/Macintosh|Mac OS X/i.test(userAgent)) {
        os = "macOS";
        osVersion = ((userAgent.match(/Mac OS X ([\d_.]+)/) || [])[1] || "").replace(/_/g, ".");
    } else if (/Linux/i.test(userAgent)) {
        os = "Linux";
    }

    // ── Device type ──
    let deviceType = "Desktop";
    if (/mobile/i.test(userAgent) && !/ipad/i.test(userAgent)) deviceType = "Mobile";
    else if (/ipad|tablet/i.test(userAgent)) deviceType = "Tablet";

    // ── Engine ──
    let engine = "Unknown";
    if (/Gecko\/\d/i.test(userAgent) && /Firefox/i.test(userAgent)) engine = "Gecko";
    else if (/AppleWebKit/i.test(userAgent)) engine = "Blink/WebKit";
    else if (/Trident/i.test(userAgent)) engine = "Trident";

    // ── Platform ──
    const platform = /Win64|WOW64/i.test(userAgent) ? "Win64"
        : /Win32/i.test(userAgent) ? "Win32"
            : /arm/i.test(userAgent) ? "ARM"
                : "";

    return { browser, browserVersion, os, osVersion, deviceType, engine, platform };
};


const generateToken = (user, sessionId) => {
    if (!sessionId) {
        throw new Error("Session ID is required");
    }

    return jwt.sign(
        {
            id: user._id,
            role: user.role,
            sessionId,
        },
        process.env.JWT_SECRET,
        {
            expiresIn: "15d",
            algorithm: "HS256",
        }
    );
};


const signup = async (req, res) => {
    try {
        const {
            name,
            email,
            password,
            employeeId,
            department,
        } = req.body;

        const existingUser = await User.findOne({
            $or: [{ email }, { employeeId }],
        });

        if (existingUser) {
            return res.status(400).json({
                success: false,
                message: "User already exists with email or employeeId",
            });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const user = await User.create({
            name,
            email,
            password: hashedPassword,
            employeeId,
            department: department,
            role: "employee"
        });

        const token = generateToken(user);

        res.status(201).json({
            success: true,
            message: "User registered successfully",
            token,
            user,
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
};


const login = async (req, res) => {
    try {
        const { email, password, deviceUUID, productId, hostname, os } = req.body;

        const user = await User.findOne({
            email,
            isDeleted: { $ne: true },
        }).select("+password");

        const isMatch = await bcrypt.compare(
            password,
            user?.password || DUMMY_PASSWORD_HASH
        );

        if (!user || !isMatch) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password.",
                ...req.loginAttemptInfo,
            });
        }

        if (user.status !== "active") {
            return res.status(403).json({
                success: false,
                message: "Your account is inactive. Contact HR.",
                ...req.loginAttemptInfo,
            });
        }

        const sessionId = uuidv4();

        const userAgent =
            req.headers["user-agent"] || "";

        const ipAddress =
            req.ip ||
            req.socket?.remoteAddress ||
            "";

        const deviceInfo = parseDeviceInfo(userAgent);

        const deviceDetails =
            parseUserAgentDetails(userAgent);

        const now = new Date();

        const sessionUpdate = await User.updateOne(
            {
                _id: user._id,
                password: user.password,
                status: "active",
                isDeleted: { $ne: true },
            },
            {
                $set: {
                    lastLogin: now,
                },

                $push: {
                    sessions: {
                        $each: [
                            {
                                sessionId,
                                deviceInfo,
                                ipAddress,
                                userAgent,
                                ...deviceDetails,
                                createdAt: now,
                                lastActive: now,
                            },
                        ],

                        $slice: -10,
                    },
                },
            }
        );

        if (!sessionUpdate.matchedCount) {
            return res.status(401).json({
                success: false,
                message:
                    "Account credentials changed. Please try again.",
            });
        }

        user.lastLogin = now;

        const token = generateToken(user, sessionId);

        // ── Device Token Logic ────────────────────────────────────────
        let deviceToken = null;
        let devicePending = false;
        let deviceApprovalId = null;

        if (deviceUUID || productId) {
            // Check if device already approved
            const matchedDevice = user.approvedDevices?.find(
                d => (productId && d.productId === productId) ||
                    (deviceUUID && d.deviceUUID === deviceUUID)
            );

            if (matchedDevice) {
                // Device approved — return existing token
                deviceToken = matchedDevice.deviceToken;
                // Update lastUsedAt
                await User.updateOne(
                    { _id: user._id, "approvedDevices.deviceToken": deviceToken },
                    { $set: { "approvedDevices.$.lastUsedAt": new Date() } }
                );
            } else {
                // New device — check if approval already pending
                const DeviceApproval = require("../models/deviceApproval.model");
                const existingRequest = await DeviceApproval.findOne({
                    user: user._id,
                    productId: productId || "",
                    status: "pending",
                });

                if (!existingRequest) {
                    // Create new approval request
                    const ipAddress = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
                        req.socket?.remoteAddress || "";
                    const userAgent = req.headers["user-agent"] || "";

                    const approval = await DeviceApproval.create({
                        user: user._id,
                        deviceUUID: deviceUUID || "",
                        productId: productId || "",
                        hostname: hostname || "",
                        os: os || "",
                        browser: parseDeviceInfo(userAgent),
                        ipAddress,
                        userAgent,
                        status: "pending",
                    });

                    deviceApprovalId = approval._id;

                    // Notify HR
                    const hrUsers = await User.find({
                        role: { $in: ["hr", "manager", "superadmin"] },
                        status: "active"
                    }).select("_id").lean();

                    const io = req.app?.get?.("io");
                    if (io) {
                        for (const hr of hrUsers) {
                            const { createNotification } = require("./notification.controller");
                            await createNotification(
                                io,
                                hr._id.toString(),
                                "New Device Approval Request",
                                `${user.name} is requesting access from a new device`,
                                "device_approval",
                                { userId: user._id, approvalId: approval._id }
                            );
                        }
                    }
                }

                devicePending = true;
            }
        }

        // Successful login should not consume a failed attempt
        if (req.loginAttemptKey) {
            await AuthAttempt.updateOne(
                {
                    _id: req.loginAttemptKey,
                    attempts: { $gt: 0 },
                },
                {
                    $inc: {
                        attempts: -1,
                    },
                }
            ).catch((error) => {
                console.error(
                    "Unable to release login attempt:",
                    error.message
                );
            });
        }

        return res.status(200).json({
            success: true,
            message: "Login successful",
            token,
            user,
            deviceToken,
            devicePending,
            deviceApprovalId,
        });

    } catch (error) {
        console.error(
            "Login error:",
            error.message
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to sign in. Please try again.",
        });
    }
};

const getMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("-password");

        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Refresh lastActive for current session
        if (req.user.sessionId) {
            await User.updateOne(
                { _id: user._id, "sessions.sessionId": req.user.sessionId },
                { $set: { "sessions.$.lastActive": new Date() } }
            );
        }

        res.json({ user });
    } catch (error) {
        res.status(500).json({ message: "Server error" });
    }
};

// ─────────────────────────────────────────────
//  GET ALL SESSIONS
// ─────────────────────────────────────────────
const getSessions = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("sessions");
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        // Mark which session is current
        const sessions = user.sessions.map((s) => ({
            sessionId: s.sessionId,
            deviceInfo: s.deviceInfo,
            ipAddress: s.ipAddress,
            createdAt: s.createdAt,
            lastActive: s.lastActive,
            isCurrent: s.sessionId === req.user.sessionId,
        }));

        // Sort: current first, then most recent
        sessions.sort((a, b) => {
            if (a.isCurrent) return -1;
            if (b.isCurrent) return 1;
            return new Date(b.lastActive) - new Date(a.lastActive);
        });

        res.json({ success: true, sessions });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  LOGOUT SPECIFIC SESSION
// ─────────────────────────────────────────────
const logoutSession = async (req, res) => {
    try {
        const { sessionId } = req.params;

        await User.updateOne(
            { _id: req.user.id },
            { $pull: { sessions: { sessionId } } }
        );

        res.json({ success: true, message: "Session logged out" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  LOGOUT ALL SESSIONS (except optionally current)
// ─────────────────────────────────────────────
const logoutAllSessions = async (req, res) => {
    try {
        const { keepCurrent } = req.body; // boolean

        if (keepCurrent && req.user.sessionId) {
            // Remove every session except the current one
            await User.updateOne(
                { _id: req.user.id },
                {
                    $pull: {
                        sessions: { sessionId: { $ne: req.user.sessionId } },
                    },
                }
            );
        } else {
            // Wipe all sessions
            await User.updateOne(
                { _id: req.user.id },
                { $set: { sessions: [] } }
            );
        }

        res.json({ success: true, message: "Sessions cleared" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const requestPasswordReset = async (req, res) => {
    const generic = {
        success: true,

        message:
            "If your account exists, a secure password reset link will be sent to your registered email.",

        ...req.resetAttemptInfo,
    };

    try {
        const email = req.body.email;

        const token = crypto
            .randomBytes(32)
            .toString("hex");

        const tokenHash = crypto
            .createHash("sha256")
            .update(token)
            .digest("hex");

        const expiresAt = new Date(
            Date.now() + 60 * 60 * 1000
        );

        const user = await User.findOneAndUpdate(
            {
                email,
                status: "active",
                isDeleted: { $ne: true },
            },
            {
                $set: {
                    passwordResetTokenHash: tokenHash,
                    passwordResetExpires: expiresAt,
                },
            },
            {
                new: true,
            }
        ).select("email name employeeId");

        if (user) {
            const resetUrl =
                `${FRONTEND_URL}/reset-password?token=${encodeURIComponent(token)}`;

            // Do not expose email delivery errors to public clients
            notifyPasswordReset(user.email, {
                resetUrl,
            }).catch((error) => {
                console.error(
                    "Password reset email failed:",
                    error.message
                );
            });
        }

        return res.status(200).json(generic);

    } catch (error) {
        console.error(
            "Password reset request failed:",
            error.message
        );

        return res.status(200).json(generic);
    }
};

const completePasswordReset = async (req, res) => {
    try {
        const {
            token,
            password,
            confirmPassword,
        } = req.body || {};

        // Validate token format
        if (
            typeof token !== "string" ||
            !/^[a-f0-9]{64}$/.test(token)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid password reset link.",
            });
        }

        // Validate password length
        if (
            typeof password !== "string" ||
            password.length < 12 ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Password must contain at least 12 characters and no more than 72 UTF-8 bytes.",
            });
        }

        // Validate confirmation
        if (password !== confirmPassword) {
            return res.status(400).json({
                success: false,
                message: "Passwords do not match.",
            });
        }

        const tokenHash = crypto
            .createHash("sha256")
            .update(token)
            .digest("hex");

        // Check token before expensive password hashing
        const validUser = await User.findOne({
            passwordResetTokenHash: tokenHash,

            passwordResetExpires: {
                $gt: new Date(),
            },

            status: "active",

            isDeleted: {
                $ne: true,
            },
        }).select("_id");

        if (!validUser) {
            return res.status(400).json({
                success: false,
                message:
                    "Password reset link is invalid, expired or already used.",
            });
        }

        const passwordHash = await bcrypt.hash(
            password,
            12
        );

        // Atomically update password and consume token
        const user = await User.findOneAndUpdate(
            {
                _id: validUser._id,

                passwordResetTokenHash: tokenHash,

                passwordResetExpires: {
                    $gt: new Date(),
                },

                status: "active",

                isDeleted: {
                    $ne: true,
                },
            },
            {
                $set: {
                    password: passwordHash,
                    sessions: [],
                },

                $unset: {
                    passwordResetTokenHash: 1,
                    passwordResetExpires: 1,
                },
            },
            {
                new: true,
                runValidators: true,
            }
        ).select("email name employeeId");

        if (!user) {
            return res.status(400).json({
                success: false,
                message:
                    "Password reset link is invalid, expired or already used.",
            });
        }

        // Disconnect existing user socket connections
        const io = req.app.get("io");

        if (io) {
            io.in(`user_${user._id.toString()}`)
                .disconnectSockets(true);
        }

        // Send password change notification
        notifyPasswordChanged(user.email, {
            employeeName: user.name,
            employeeId: user.employeeId,
            email: user.email,
        }).catch((error) => {
            console.error(
                "Password change notification failed:",
                error.message
            );
        });

        return res.status(200).json({
            success: true,
            message:
                "Password updated successfully. Please sign in with your new password.",
        });

    } catch (error) {
        console.error(
            "Password reset completion failed:",
            error.message
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to update password. Please try again.",
        });
    }
};

module.exports = {
    signup,
    login,
    getMe,
    getSessions,
    logoutSession,
    logoutAllSessions,
    requestPasswordReset,
    completePasswordReset,
};
