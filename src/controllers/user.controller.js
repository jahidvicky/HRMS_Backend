const User = require("../models/user.model");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { validateBankDetails } = require("../utils/validators/bankDetails.validator");
const {
    notifyWelcome,
    notifyShiftChanged,
    notifyPasswordChanged,
    notifyAccountPasswordChangeOtp,
} = require("../services/emailNotify");
const { makePrivateFileUrl } = require("../utils/privateFiles");
const { canChangeRole } = require("../utils/securityRules");
const { canManageRole } = require("../utils/accountAccess");

const directoryFields = new Set([
    "_id", "name", "email", "employeeId", "role", "department", "designation",
    "status", "avatar", "reportingTo", "joiningDate", "shift",
]);
const restrictDirectoryEntry = (entry, actor) => {
    if (actor.role === "tl" || !canManageRole(actor.role, entry.role)) {
        return Object.fromEntries(Object.entries(entry).filter(([key]) => directoryFields.has(key)));
    }
    return entry;
};

const isProd =
    process.env.NODE_ENV === "production";

const FRONTEND_URL = isProd
    ? "https://wwlhrms.digitalwebguider.com"
    : "http://localhost:5173";

const secureDocumentLinks = (documents, userId) => {
    const result = documents?.toObject ? documents.toObject() : { ...(documents || {}) };
    for (const key of ["aadhaar", "pan", "passbook"]) {
        if (result[key]?.url) result[key].url = makePrivateFileUrl(userId, result[key].url, "documents");
    }
    if (Array.isArray(result.others)) {
        result.others = result.others.map((doc) => ({
            ...doc,
            url: doc.url ? makePrivateFileUrl(userId, doc.url, "documents") : "",
        }));
    }
    return result;
};


// ─────────────────────────────────────────────
//  GENERATE EMPLOYEE ID
// ─────────────────────────────────────────────
const generateEmployeeId = async () => {
    const COMPANY_PREFIX = "WWL";

    const lastUser = await User.findOne({
        employeeId: new RegExp(`^${COMPANY_PREFIX}\\d+$`),
    }).sort({ employeeId: -1 });

    let number = 119;
    if (lastUser) {
        const lastNumber = parseInt(lastUser.employeeId.replace(COMPANY_PREFIX, ""));
        if (!isNaN(lastNumber)) number = lastNumber + 1;
    }

    return `${COMPANY_PREFIX}${number}`;
};


// ─────────────────────────────────────────────
//  CREATE USER (HR)
// ─────────────────────────────────────────────
const createUserByHR = async (req, res) => {
    try {
        const {
            name, email, password, role,
            monthlySalary, department, designation,
            phone, dob, maritalStatus, nationality,
            reportingTo,   // ← NEW: TL's _id to assign this employee to a team
        } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                success: false,
                message: "name, email and password are required",
            });
        }

        if (phone) {
            const cleanPhone = phone.toString().replace(/\D/g, "");
            const isValid =
                /^[0-9]{10}$/.test(cleanPhone) ||
                (/^91[0-9]{10}$/.test(cleanPhone));
            if (!isValid) {
                return res.status(400).json({
                    success: false,
                    message: "Enter a valid 10-digit mobile number",
                });
            }
        }

        const allowedRolesByCreator = {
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

        const creatorRole = req.user.role?.toLowerCase();
        const targetRole = (role || "employee").toLowerCase();

        const permitted = allowedRolesByCreator[creatorRole] || [];

        if (!permitted.includes(targetRole)) {
            return res.status(403).json({
                success: false,
                message: `${creatorRole.toUpperCase()} cannot create a user with role "${targetRole}"`,
            });
        }

        // HR cannot select/use HR department
        if (
            creatorRole === "hr" &&
            department?.toLowerCase() === "hr"
        ) {
            return res.status(403).json({
                success: false,
                message: "HR cannot create a user under the HR department",
            });
        }
        // ─────────────────────────────────────────────────────

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ success: false, message: "User already exists" });
        }

        // Manager / Superadmin are org-wide roles — they don't belong to a department
        if (["manager", "superadmin"].includes(targetRole) && department) {
            return res.status(400).json({
                success: false,
                message: `${targetRole === "manager" ? "Manager" : "Superadmin"} accounts cannot be assigned to a department`,
            });
        }

        const employeeId = await generateEmployeeId(name);

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        // Parse joining date at noon IST to avoid UTC day-shift
        const parsedJoiningDate = req.body.joiningDate
            ? new Date(new Date(req.body.joiningDate + "T12:00:00+05:30").toLocaleString("en-US", { timeZone: "Asia/Kolkata" }))
            : new Date();

        const user = await User.create({
            name,
            email,
            phone: phone || "",
            ...(dob ? { dob } : {}),
            ...(maritalStatus ? { maritalStatus } : {}),
            ...(nationality ? { nationality } : {}),
            password: hashedPassword,
            employeeId,
            role: role || "employee",
            department: department || null,
            designation: designation || "",
            joiningDate: parsedJoiningDate,
            salary: {
                monthly: monthlySalary || 0,
                perDay: 0,
            },
            ...(reportingTo ? { reportingTo } : {}),
        });

        const crypto = require("crypto");
        const resetToken = crypto.randomBytes(32).toString("hex");
        user.passwordResetTokenHash = crypto.createHash("sha256").update(resetToken).digest("hex");
        user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
        await user.save();

        await notifyWelcome(email, {
            employeeName: name,
            employeeId: user.employeeId,
            designation: designation || "",
            department: department || "",

            resetUrl:
                `${FRONTEND_URL}/reset-password?token=${encodeURIComponent(resetToken)}`,
        });

        res.status(201).json({
            success: true,
            message: "User created successfully",
            user,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  GET ALL USERS
// ─────────────────────────────────────────────
const getAllUsers = async (req, res) => {
    try {
        let filter = {};

        if (req.user.role === "hr") {
            filter.role = { $in: ["employee", "tl", "hr"] };
            filter.isDeleted = { $ne: true };
        } else if (req.user.role === "manager") {
            filter.role = { $in: ["employee", "tl", "hr", "manager"] };
            filter.status = { $ne: "terminated" };
            filter.isDeleted = { $ne: true };
        } else if (req.user.role === "tl") {
            filter.reportingTo = req.user._id;
            filter.isDeleted = { $ne: true };
        } else if (req.user.role === "superadmin") {
            filter.role = { $in: ["employee", "tl", "hr", "manager", "superadmin"] };
            filter.isDeleted = { $ne: true };
        }

        // Optional: only applied when the caller explicitly asks for it,
        // so existing screens that need all employees are unaffected.
        if (req.query.status === "active") {
            filter.status = "active";
        }

        // Optional role narrowing (only within roles the caller is already allowed to see)
        if (req.query.role) {
            const requestedRole = req.query.role.toLowerCase();

            if (!filter.role) {
                // e.g. TL: no role filter set above, so apply the requested one directly
                filter.role = requestedRole;
            } else if (filter.role.$in?.includes(requestedRole)) {
                filter.role = requestedRole;
            }
        }

        const query = User.find(filter);
        // Team leaders need directory fields, not bank, ID or device credentials.
        if (req.user.role === "tl") {
            query.select("name email employeeId role department designation status avatar reportingTo joiningDate shift");
        } else {
            query.select("-password");
        }
        const users = await query;

        const safeUsers = users.map(user => {
            const u = user.toJSON();
            if (!["hr", "manager", "superadmin"].includes(req.user.role)) {
                delete u.salary;
            }
            return restrictDirectoryEntry(u, req.user);
        });

        res.status(200).json({
            success: true,
            count: safeUsers.length,
            users: safeUsers,
        });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};



// ─────────────────────────────────────────────
//  GET ALL TLs  (HR uses this to populate dropdown)
// ─────────────────────────────────────────────
const getAllTLs = async (req, res) => {
    try {
        const tls = await User.find({ role: "tl", status: "active" }).select("_id name employeeId department");
        res.status(200).json({ success: true, tls });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


const getUserList = async (req, res) => {
    try {
        const roleMap = {
            // HR can manage employee and TL salaries.
            // HR cannot manage another HR's salary.
            hr: ["employee", "tl"],

            // Manager can manage employee, TL and HR salaries.
            manager: ["employee", "tl", "hr"],

            // Superadmin can manage employee, TL and HR salaries.
            superadmin: ["manager", "employee", "tl", "hr"],
        };

        const allowedRoles = roleMap[req.user.role];

        if (!allowedRoles) {
            return res.status(403).json({
                success: false,
                message: "Access denied — insufficient permission",
            });
        }

        const users = await User.find({
            role: { $in: allowedRoles },

            // Keep terminated users out of salary management.
            status: { $ne: "terminated" },

            // Don't show the logged-in user in the picker.
            _id: { $ne: req.user._id },

            isDeleted: { $ne: true },
        })
            .select("_id name employeeId role department designation status")
            .sort({ name: 1 })
            .lean();

        res.status(200).json({
            success: true,
            users,
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
};



// ─────────────────────────────────────────────
//  ASSIGN TEAM MEMBERS TO TL  (HR bulk-assign)
//  PATCH /users/assign-team
//  body: { tlId: "...", employeeIds: ["...", "..."] }
// ─────────────────────────────────────────────
const assignTeamToTL = async (req, res) => {
    try {
        const { tlId, employeeIds } = req.body;

        if (!tlId || !Array.isArray(employeeIds) || employeeIds.length === 0) {
            return res.status(400).json({
                success: false,
                message: "tlId and a non-empty employeeIds array are required",
            });
        }

        const tl = await User.findById(tlId);
        if (!tl || tl.role !== "tl") {
            return res.status(400).json({ success: false, message: "Invalid TL id" });
        }

        const result = await User.updateMany(
            {
                _id: { $in: employeeIds },
                role: "employee",          // hr / manager / superadmin / tl can't be assigned
                status: "active",
                isDeleted: { $ne: true },
            },
            { $set: { reportingTo: tlId } }
        );

        if (result.modifiedCount === 0) {
            return res.status(400).json({
                success: false,
                message: "No eligible employees found. Only active employees can be assigned.",
            });
        }

        res.status(200).json({
            success: true,
            message: `${result.modifiedCount} employee(s) assigned to ${tl.name}`,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  GET SINGLE USER
// ─────────────────────────────────────────────
const getSingleUser = async (req, res) => {
    try {
        const query = User.findById(req.params.id);
        if (req.user.role === "tl") {
            query.select("name email employeeId role department designation status avatar reportingTo joiningDate shift");
        } else {
            query.select("-password");
        }
        const user = await query;

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        if (req.user.role === "tl" && user._id.toString() !== req.user._id.toString() &&
            user.reportingTo?.toString() !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        let userData = user.toJSON();

        if (!["hr", "manager", "superadmin"].includes(req.user.role)) {
            delete userData.salary;
        }

        res.status(200).json({ success: true, user: restrictDirectoryEntry(userData, req.user) });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  GET EMPLOYEES BY TL
//  GET /users/tl/:tlId/employees
// ─────────────────────────────────────────────
const getEmployeesByTL = async (req, res) => {
    try {
        const { tlId } = req.params;

        const tl = await User.findById(tlId);
        if (!tl || tl.role !== "tl") {
            return res.status(400).json({ success: false, message: "Invalid TL id" });
        }

        const employees = await User.find({
            reportingTo: tlId,
            role: "employee",              // never hr / manager / superadmin / tl
            status: "active",
            isDeleted: { $ne: true },
        }).select("_id name employeeId department designation reportingTo");

        res.status(200).json({ success: true, employees });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  UNASSIGN EMPLOYEE FROM TL
//  PATCH /users/unassign-employee
//  body: { employeeId: "..." }
// ─────────────────────────────────────────────
const unassignEmployeeFromTL = async (req, res) => {
    try {
        const { employeeId } = req.body;

        if (!employeeId) {
            return res.status(400).json({ success: false, message: "employeeId is required" });
        }

        const employee = await User.findOne({
            _id: employeeId,
            status: "active",
        });

        if (!employee) {
            return res.status(404).json({
                success: false,
                message: "Employee not found or employee is not active",
            });
        }

        await User.findByIdAndUpdate(employeeId, { $unset: { reportingTo: "" } });

        res.status(200).json({ success: true, message: `${employee.name} unassigned successfully` });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  UPDATE USER (HR)
// ─────────────────────────────────────────────
const updateUser = async (req, res) => {
    try {
        const updates = req.body || {};
        const targetId = req.params.id;
        const target = await User.findById(targetId).select("role");
        if (!target) return res.status(404).json({ success: false, message: "User not found" });
        if (!canManageRole(req.user.role, target.role)) {
            return res.status(403).json({ success: false, message: "Cannot update this account" });
        }

        const allowedFields = ["name", "email", "phone", "dob", "maritalStatus", "nationality", "department", "designation", "joiningDate", "status", "reportingTo", "salary", "shift", "employmentType", "noticePeriod", "probationEndDate"];
        const flatUpdates = {};
        for (const field of allowedFields) {
            if (Object.prototype.hasOwnProperty.call(updates, field)) flatUpdates[field] = updates[field];
        }

        if (Object.prototype.hasOwnProperty.call(updates, "role")) {
            const requestedRole = String(updates.role).toLowerCase();
            if (!["employee", "tl", "manager", "hr", "superadmin"].includes(requestedRole)) {
                return res.status(400).json({ success: false, message: "Invalid role" });
            }
            if (!canChangeRole(req.user, { _id: targetId, role: target.role }, requestedRole)) {
                return res.status(403).json({ success: false, message: "Only a superadmin may change another user's role" });
            }
            if (requestedRole !== target.role) {
                if (req.user.role !== "superadmin" || req.user._id.toString() === targetId) {
                    return res.status(403).json({ success: false, message: "Only a superadmin may change another user's role" });
                }
                flatUpdates.role = requestedRole;
            }
        }

        // Manager / Superadmin are org-wide roles — strip department/designation
        // if the target role is (or is being changed to) one of these.
        const targetRole = (flatUpdates.role || target.role || "").toLowerCase();
        if (["manager", "superadmin"].includes(targetRole)) {
            flatUpdates.department = null;
            flatUpdates.designation = "";
        }

        if (updates.salary && typeof updates.salary === "object") {
            delete flatUpdates.salary;
            if (updates.salary.monthly !== undefined) {
                flatUpdates["salary.monthly"] = updates.salary.monthly;
            }
            if (updates.salary.perDay !== undefined) {
                flatUpdates["salary.perDay"] = updates.salary.perDay;
            }
        }

        const user = await User.findOneAndUpdate(
            { _id: req.params.id, role: target.role },
            { $set: flatUpdates },
            { new: true, runValidators: true }
        ).select("-password");

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        res.status(200).json({ success: true, message: "User updated", user });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  DELETE USER (HR)
// ─────────────────────────────────────────────
const deleteUser = async (req, res) => {
    try {
        const now = new Date();
        const user = await User.findByIdAndUpdate(
            req.params.id,
            {
                $set: {
                    status: "terminated",
                    isDeleted: true,
                    deletedAt: now,
                    deletedBy: req.user._id,
                    exitDate: now,
                }
            },
            { new: true }
        );

        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        res.status(200).json({ success: true, message: "Employee removed. History preserved." });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  UPDATE USER STATUS (HR)
// ─────────────────────────────────────────────
const updateUserStatus = async (req, res) => {
    try {
        const { status } = req.body;

        const allowed = ["active", "inactive", "terminated"];
        if (!allowed.includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid status value" });
        }

        const target = await User.findById(req.params.id);
        if (!target) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        if (target._id.toString() === req.user._id.toString()) {
            return res.status(400).json({ success: false, message: "You cannot change your own status" });
        }

        if (status === "terminated" && req.user.role !== "hr" && req.user.role !== "manager") {
            return res.status(403).json({ success: false, message: "Only HR & Manager can terminate users" });
        }

        if (target.role === "superadmin" && req.user.role !== "superadmin") {
            return res.status(403).json({ success: false, message: "Not allowed to modify superadmin" });
        }

        const wasActive = target.status === "active";
        target.status = status;

        if (wasActive && status !== "active") {
            const now = new Date();
            target.exitDate = now;
            if (!target.relievingDate) target.relievingDate = now;
        } else if (status === "active") {
            target.exitDate = null; // reactivated — clear any old exit date
            target.relievingDate = null;
        }

        await target.save();

        res.status(200).json({
            success: true,
            message: `User status updated to ${status}`,
            user: target,
        });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  UPDATE MY PROFILE (Employee self-service)
// ─────────────────────────────────────────────
const updateMyProfile = async (req, res) => {
    try {
        const ALLOWED_FIELDS = [
            "phone", "dob", "avatar", "maritalStatus", "nationality",
            "guardianName", "bloodGroup", "emergencyContact",
        ];

        // HR and Manager can also update their own name, email, phone
        const PRIVILEGED_FIELDS = ["name", "email"];
        const isPrivileged = ["hr", "manager", "superadmin"].includes(req.user.role);

        const updates = {};

        ALLOWED_FIELDS.forEach(field => {
            if (req.body[field] !== undefined) {
                updates[field] = req.body[field];
            }
        });

        if (isPrivileged) {
            PRIVILEGED_FIELDS.forEach(field => {
                if (req.body[field] !== undefined) {
                    updates[field] = req.body[field];
                }
            });
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ success: false, message: "No valid fields to update" });
        }

        // If email is being updated, check it's not taken
        if (updates.email) {
            const existing = await User.findOne({ email: updates.email.toLowerCase() });
            if (existing && existing._id.toString() !== req.user._id.toString()) {
                return res.status(400).json({ success: false, message: "Email already in use" });
            }
            updates.email = updates.email.toLowerCase().trim();
        }

        const user = await User.findByIdAndUpdate(
            req.user._id,
            updates,
            { new: true, runValidators: true }
        ).select("-password -salary");

        res.status(200).json({ success: true, message: "Profile updated", user });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  CHANGE MY PASSWORD
// ─────────────────────────────────────────────
const hashPasswordChangeOtp = (userId, otp) => crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(`${userId}:${otp}`)
    .digest("hex");

const requestMyPasswordChange = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;

        if (
            typeof currentPassword !== "string" ||
            !currentPassword ||
            Buffer.byteLength(currentPassword, "utf8") > 72 ||
            typeof newPassword !== "string" ||
            !newPassword
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Valid current and new passwords are required.",
            });
        }

        if (
            newPassword.length < 12 ||
            Buffer.byteLength(newPassword, "utf8") > 72
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "New password must contain at least 12 characters and no more than 72 UTF-8 bytes.",
            });
        }

        const user = await User.findById(req.user._id).select("+password");
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        const isMatch = await bcrypt.compare(currentPassword, user.password);
        if (!isMatch) {
            return res.status(400).json({ success: false, message: "Current password is incorrect" });
        }

        // New password must be different from the current one
        const isSamePassword = await bcrypt.compare(newPassword, user.password);
        if (isSamePassword) {
            return res.status(400).json({
                success: false,
                message: "New password cannot be the same as your current password",
            });
        }

        const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
        const pendingPasswordHash = await bcrypt.hash(newPassword, 12);
        user.passwordChangeOtpHash = hashPasswordChangeOtp(user._id, otp);
        user.passwordChangeOtpExpires = new Date(Date.now() + 10 * 60 * 1000);
        user.passwordChangeOtpAttempts = 0;
        user.pendingPasswordHash = pendingPasswordHash;
        await user.save();

        try {
            await notifyAccountPasswordChangeOtp(user.email, { employeeName: user.name, employeeId: user.employeeId, otp });
        } catch (emailError) {
            await User.updateOne({ _id: user._id }, { $unset: {
                passwordChangeOtpHash: 1,
                passwordChangeOtpExpires: 1,
                pendingPasswordHash: 1,
            } });
            console.error("Password-change OTP email failed:", emailError.message);
            return res.status(503).json({ success: false, message: "Could not send the verification code. Your password has not been changed; please try again." });
        }

        return res.status(200).json({ success: true, message: "A verification code was sent to your registered email. It expires in 10 minutes." });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const verifyMyPasswordChange = async (req, res) => {
    try {
        const otp = String(req.body?.otp || "");
        if (!/^\d{6}$/.test(otp)) return res.status(400).json({ success: false, message: "Enter the 6-digit verification code." });

        const user = await User.findById(req.user._id).select("+passwordChangeOtpHash +passwordChangeOtpExpires +passwordChangeOtpAttempts +pendingPasswordHash +tokenVersion");
        if (!user?.pendingPasswordHash || !user.passwordChangeOtpHash || !user.passwordChangeOtpExpires || user.passwordChangeOtpExpires <= new Date()) {
            return res.status(410).json({ success: false, message: "The verification code expired. Request a new code." });
        }
        if ((user.passwordChangeOtpAttempts || 0) >= 5) return res.status(429).json({ success: false, message: "Too many incorrect codes. Request a new code." });

        const candidateHash = hashPasswordChangeOtp(user._id, otp);
        if (candidateHash.length !== user.passwordChangeOtpHash.length || !crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(user.passwordChangeOtpHash))) {
            const attempt = await User.findOneAndUpdate(
                { _id: user._id, passwordChangeOtpHash: user.passwordChangeOtpHash, passwordChangeOtpExpires: { $gt: new Date() }, passwordChangeOtpAttempts: { $lt: 5 } },
                { $inc: { passwordChangeOtpAttempts: 1 } },
                { new: true }
            ).select("+passwordChangeOtpAttempts");
            if (!attempt) return res.status(409).json({ success: false, message: "The code expired or is no longer valid. Request a new code." });
            return res.status(attempt.passwordChangeOtpAttempts >= 5 ? 429 : 400).json({ success: false, message: attempt.passwordChangeOtpAttempts >= 5 ? "Too many incorrect codes. Request a new code." : "Incorrect verification code." });
        }

        const newVersion = (user.tokenVersion || 0) + 1;
        const updated = await User.findOneAndUpdate(
            {
                _id: user._id,
                passwordChangeOtpHash: candidateHash,
                passwordChangeOtpExpires: { $gt: new Date() },
                passwordChangeOtpAttempts: { $lt: 5 },
            },
            {
                $set: { password: user.pendingPasswordHash, passwordChangedAt: new Date() },
                $inc: { tokenVersion: 1 },
                $unset: {
                    passwordChangeOtpHash: 1,
                    passwordChangeOtpExpires: 1,
                    passwordChangeOtpAttempts: 1,
                    pendingPasswordHash: 1,
                    passwordResetTokenHash: 1,
                    passwordResetExpires: 1,
                },
            },
            { new: true }
        );
        if (!updated) return res.status(409).json({ success: false, message: "The code is no longer valid. Request a new code." });

        notifyPasswordChanged(user.email, { employeeName: user.name, employeeId: user.employeeId, email: user.email })
            .catch((emailError) => console.error("Password change confirmation email failed:", emailError.message));

        const token = jwt.sign(
            { id: user._id, role: user.role, tokenVersion: newVersion, iat: Math.ceil(Date.now() / 1000) },
            process.env.JWT_SECRET,
            { expiresIn: "15d", algorithm: "HS256" }
        );
        return res.status(200).json({ success: true, message: "Password changed successfully.", token });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to verify the password-change code." });
    }
};


// ─────────────────────────────────────────────
//  UPLOAD AVATAR
// ─────────────────────────────────────────────
const uploadAvatar = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: "No file uploaded" });
        }

        const { storeAvatar } = require("../services/avatarStorage");
        const avatarUrl = await storeAvatar(req.user._id, req.file.buffer);

        const user = await User.findByIdAndUpdate(
            req.user._id,
            { avatar: avatarUrl },
            { new: true }
        ).select("-password -salary");

        res.status(200).json({ success: true, avatarUrl, user });

    } catch (error) {
        res.status(error.status || (error.message?.includes("unsupported image") ? 400 : 500))
            .json({ success: false, message: "Could not save the profile photo. Please use a valid image and try again." });
    }
};


// ─────────────────────────────────────────────
//  GET GOVERNMENT ID
// ─────────────────────────────────────────────
const getGovernmentId = async (req, res) => {
    try {
        const targetId = req.params.id || req.user._id;

        if (
            req.user.role === "employee" &&
            req.user._id.toString() !== targetId.toString()
        ) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const user = await User.findById(targetId).select("+governmentIds");
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        res.status(200).json({
            success: true,
            governmentIds: user.governmentIds
        });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  UPDATE GOVERNMENT ID
// ─────────────────────────────────────────────
const updateGovernmentId = async (req, res) => {
    try {
        const targetId = req.params.id || req.user._id;
        const { governmentIds } = req.body;

        if (!governmentIds) {
            return res.status(400).json({ success: false, message: "governmentIds is required" });
        }

        if (
            req.user.role === "employee" &&
            req.user._id.toString() !== targetId.toString()
        ) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        if (
            governmentIds.pan &&
            !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(governmentIds.pan)
        ) {
            return res.status(400).json({ success: false, message: "Invalid PAN format" });
        }

        if (
            governmentIds.aadhaar &&
            !/^\d{12}$/.test(governmentIds.aadhaar)
        ) {
            return res.status(400).json({ success: false, message: "Invalid Aadhaar format" });
        }

        const normalizedPan = governmentIds.pan ? governmentIds.pan.trim().toUpperCase() : "";
        const normalizedAadhaar = governmentIds.aadhaar ? governmentIds.aadhaar.trim() : "";

        const user = await User.findByIdAndUpdate(
            targetId,
            { governmentIds: { pan: normalizedPan, aadhaar: normalizedAadhaar } },
            { new: true, runValidators: true }
        ).select("+governmentIds");

        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        res.status(200).json({
            success: true,
            message: "Government IDs saved successfully",
            governmentIds: user.governmentIds,
        });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  GET BANK DETAILS
// ─────────────────────────────────────────────
const getBankDetails = async (req, res) => {
    try {
        const targetId = req.params.id || req.user._id;

        if (
            req.user.role === "employee" &&
            req.user._id.toString() !== targetId.toString()
        ) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const user = await User.findById(targetId).select("+bankDetails");
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        res.status(200).json({ success: true, bankDetails: user.bankDetails });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  UPDATE BANK DETAILS
// ─────────────────────────────────────────────
const updateBankDetails = async (req, res) => {
    try {
        const targetId = req.params.id || req.user._id;
        const { accountHolderName, accountNumber, bankName, ifscCode, branchName, accountType } = req.body;
        if (!accountHolderName || !accountNumber || !ifscCode) {
            return res.status(400).json({
                success: false,
                message: "accountHolderName, accountNumber and ifscCode are required",
            });
        }

        const user2 = await User.findById(targetId);
        if (!user2) return res.status(404).json({ success: false, message: "User not found" });

        const normalize = (str) =>
            str.toLowerCase().replace(/\s+/g, " ").trim();

        if (normalize(user2.name) !== normalize(accountHolderName)) {
            return res.status(400).json({
                success: false,
                message: "Account holder name must match your profile name",
            });
        }

        if (
            req.user.role === "employee" &&
            req.user._id.toString() !== targetId.toString()
        ) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const validation = await validateBankDetails({
            accountNumber,
            ifsc: ifscCode,
            accountHolderName,
        });

        if (!validation.valid) {
            return res.status(400).json({
                success: false,
                message: "Bank details validation failed",
                errors: validation.errors,
            });
        }

        const resolvedBankName = bankName || validation.bankInfo?.bank || "";
        const resolvedBranchName = branchName || validation.bankInfo?.branch || "";

        const user = await User.findByIdAndUpdate(
            targetId,
            {
                bankDetails: {
                    accountHolderName: accountHolderName.trim(),
                    accountNumber: accountNumber.trim(),
                    bankName: resolvedBankName,
                    ifscCode: ifscCode.toUpperCase(),
                    branchName: resolvedBranchName,
                    accountType: accountType || "savings",
                },
            },
            { new: true, runValidators: true }
        ).select("+bankDetails");

        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        res.status(200).json({
            success: true,
            message: "Bank details validated and saved",
            bankDetails: user.bankDetails,
            verification: {
                ifscValid: true,
                bank: validation.bankInfo?.bank,
                branch: validation.bankInfo?.branch,
                city: validation.bankInfo?.city,
                state: validation.bankInfo?.state,
                warning: validation.warning || null,
            },
        });

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


const getSalesUsers = async (req, res) => {
    try {

        const users = await User.find({
            department: "Sales",
            designation: {
                $in: ["Business Development Manager"]
            }
        }).select("name email designation role");

        res.status(200).json({
            success: true,
            users,
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
};



const uploadEmployeeDocument = async (req, res) => {
    try {
        const targetId = req.params.id || req.user._id;
        const docType = req.params.type; // aadhaar | pan | passbook | other
        const validTypes = ["aadhaar", "pan", "passbook", "other"];

        if (!validTypes.includes(docType)) {
            return res.status(400).json({ success: false, message: "Invalid document type" });
        }

        if (!req.file) {
            return res.status(400).json({ success: false, message: "No file uploaded" });
        }

        if (
            req.user.role === "employee" &&
            req.user._id.toString() !== targetId.toString()
        ) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const fileUrl = `/uploads/documents/${req.file.filename}`;
        const originalName = req.file.originalname;
        const label = req.body.label || "Other Document";

        let update;
        if (docType === "other") {
            // push a new entry into the others array
            update = {
                $push: {
                    "documents.others": {
                        url: fileUrl,
                        originalName,
                        label,
                        uploadedAt: new Date(),
                        verified: false,
                        verifiedAt: null,
                        verifiedBy: null,
                    },
                },
            };
        } else {
            update = {
                $set: {
                    [`documents.${docType}`]: {
                        url: fileUrl,
                        originalName,
                        uploadedAt: new Date(),
                        verified: false,
                        verifiedAt: null,
                        verifiedBy: null,
                    },
                },
            };
        }

        const user = await User.findByIdAndUpdate(targetId, update, { new: true }).select("+documents");
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        res.status(200).json({
            success: true,
            message: "Document uploaded successfully",
            documents: secureDocumentLinks(user.documents, req.user._id),
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  GET EMPLOYEE DOCUMENTS
//  GET /users/me/documents
//  GET /users/:id/documents  (HR/manager)
// ─────────────────────────────────────────────
const getEmployeeDocuments = async (req, res) => {
    try {
        const targetId = req.params.id || req.user._id;

        if (
            req.user.role === "employee" &&
            req.user._id.toString() !== targetId.toString()
        ) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const user = await User.findById(targetId)
            .select("+documents")
            .populate("documents.aadhaar.verifiedBy", "name")
            .populate("documents.pan.verifiedBy", "name")
            .populate("documents.passbook.verifiedBy", "name")
            .populate("documents.others.verifiedBy", "name");

        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        res.status(200).json({ success: true, documents: secureDocumentLinks(user.documents, req.user._id) });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─────────────────────────────────────────────
//  VERIFY DOCUMENT  (HR / manager only)
//  PUT /users/:id/documents/:type/verify
//  PUT /users/:id/documents/other/:otherId/verify
// ─────────────────────────────────────────────
const verifyEmployeeDocument = async (req, res) => {
    try {
        const { id: targetId, type, otherId } = req.params;

        // if otherId exists → this is OTHER document verification
        const docType = otherId ? "other" : type;

        const validTypes = ["aadhaar", "pan", "passbook", "other"];

        if (!validTypes.includes(docType)) {
            return res.status(400).json({
                success: false,
                message: "Invalid document type",
            });
        }

        let update;
        if (docType === "other") {
            // verify a specific entry inside the others array
            update = {
                $set: {
                    "documents.others.$[elem].verified": true,
                    "documents.others.$[elem].verifiedAt": new Date(),
                    "documents.others.$[elem].verifiedBy": req.user._id,
                },
            };
        } else {
            update = {
                $set: {
                    [`documents.${docType}.verified`]: true,
                    [`documents.${docType}.verifiedAt`]: new Date(),
                    [`documents.${docType}.verifiedBy`]: req.user._id,
                },
            };
        }

        const options = docType === "other"
            ? { new: true, arrayFilters: [{ "elem._id": otherId }] }
            : { new: true };

        const user = await User.findByIdAndUpdate(targetId, update, options).select("+documents");
        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        res.status(200).json({
            success: true,
            message: "Document verified",
            documents: user.documents,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};



// ─────────────────────────────────────────────
//  UPDATE SHIFT — single employee
//  PUT /users/:id/shift
//  body: { shift: { type, startHour, startMinute, endHour, endMinute,
//                   graceMinutes, halfDayAfterMinutes, label } }
// ─────────────────────────────────────────────
const updateEmployeeShift = async (req, res) => {
    try {
        const { shift } = req.body;
        if (!shift) {
            return res.status(400).json({ success: false, message: "shift object is required" });
        }

        const ALLOWED = ["type", "startHour", "startMinute", "endHour", "endMinute",
            "graceMinutes", "halfDayAfterMinutes", "label"];

        // Build the full shift object with defaults so we always write
        // a complete sub-document — avoids "Cannot create field in null" error
        // on users whose shift field was never initialised.
        const shiftDefaults = {
            type: "default",
            startHour: 10, startMinute: 0,
            endHour: 19, endMinute: 0,
            graceMinutes: 15, halfDayAfterMinutes: 30,
            label: "",
        };

        const mergedShift = { ...shiftDefaults };
        ALLOWED.forEach(k => { if (shift[k] !== undefined) mergedShift[k] = shift[k]; });

        const user = await User.findByIdAndUpdate(
            req.params.id,
            { $set: { shift: mergedShift } },   // write whole object, not dotted paths
            { new: true, runValidators: true }
        ).select("-password");

        if (!user) return res.status(404).json({ success: false, message: "User not found" });

        // ── Helpers ──────────────────────────────────────────────────────────
        const pad2 = (n) => String(n).padStart(2, "0");
        const to12h = (h, m) => {
            const ampm = h >= 12 ? "PM" : "AM";
            return `${h % 12 || 12}:${pad2(m)} ${ampm}`;
        };

        const s = user.shift;
        const startTime = to12h(s.startHour, s.startMinute);
        const endTime = to12h(s.endHour, s.endMinute);
        const shiftLabel = s.label || `${startTime} – ${endTime}`;
        const changedBy = req.user?.name || "HR";

        // Always show times clearly — never append times to a label that
        // already contains them (preset labels include the time in brackets)
        const shiftDisplay = `${startTime} – ${endTime}${s.label ? ` (${s.label})` : ""}`;

        // ── Email (fire-and-forget) ──────────────────────────────────────────
        notifyShiftChanged(user.email, {
            employeeName: user.name,
            shiftLabel: shiftDisplay,
            startTime,
            endTime,
            graceMinutes: s.graceMinutes,
            halfDayAfterMinutes: s.halfDayAfterMinutes,
            changedBy,
        }).catch(err => console.error("Shift email error:", err));

        // ── In-app notification ──────────────────────────────────────────────
        const io = req.app.get("io");
        if (io) {
            const { createNotification } = require("./notification.controller");
            await createNotification(
                io,
                user._id,
                "🕐 Shift Timing Updated",
                `Your shift has been changed to ${shiftDisplay} by ${changedBy}.`,
                "system",
                {
                    shiftLabel, startTime, endTime,
                    graceMinutes: s.graceMinutes,
                    halfDayAfterMinutes: s.halfDayAfterMinutes
                }
            );
        }

        res.status(200).json({ success: true, message: "Shift updated", shift: user.shift, user });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  BULK UPDATE SHIFT — apply same shift to many / all employees
//  PUT /users/bulk-shift
//  body: { employeeIds: ["id1","id2",...] | "all", shift: {...} }
// ─────────────────────────────────────────────
const bulkUpdateShift = async (req, res) => {
    try {
        const { employeeIds, shift } = req.body;
        if (!shift) {
            return res.status(400).json({ success: false, message: "shift object is required" });
        }

        const ALLOWED = ["type", "startHour", "startMinute", "endHour", "endMinute",
            "graceMinutes", "halfDayAfterMinutes", "label"];

        const shiftDefaults = {
            type: "default",
            startHour: 10, startMinute: 0,
            endHour: 19, endMinute: 0,
            graceMinutes: 15, halfDayAfterMinutes: 30,
            label: "",
        };

        const mergedShift = { ...shiftDefaults };
        ALLOWED.forEach(k => { if (shift[k] !== undefined) mergedShift[k] = shift[k]; });

        // Fetch affected users BEFORE updating (need email + name)
        let filter = {};
        if (employeeIds === "all") {
            filter = { role: { $in: ["employee", "tl", "hr", "manager"] } };
        } else if (Array.isArray(employeeIds) && employeeIds.length > 0) {
            filter = { _id: { $in: employeeIds } };
        } else {
            return res.status(400).json({
                success: false,
                message: "employeeIds must be an array of IDs or \"all\"",
            });
        }

        const roles = ["employee", "tl", "hr", "manager", "superadmin"]
            .filter(role => canManageRole(req.user.role, role));
        filter.role = { $in: roles };
        // Use the same authorization filter for both notification and update.
        if (Array.isArray(employeeIds)) filter._id = { $in: employeeIds, $ne: req.user._id };
        else filter._id = { $ne: req.user._id };
        const affectedUsers = await User.find({
            ...filter,
        }).select("name email").lean();

        const result = await User.updateMany(filter, { $set: { shift: mergedShift } });

        // ── Helpers ──────────────────────────────────────────────────────────
        const pad2 = (n) => String(n).padStart(2, "0");
        const to12h = (h, m) => {
            const ampm = h >= 12 ? "PM" : "AM";
            return `${h % 12 || 12}:${pad2(m)} ${ampm}`;
        };

        const startTime = to12h(shift.startHour ?? 10, shift.startMinute ?? 0);
        const endTime = to12h(shift.endHour ?? 19, shift.endMinute ?? 0);
        const shiftLabel = shift.label || `${startTime} – ${endTime}`;
        const changedBy = req.user?.name || "HR";

        const shiftDisplay = `${startTime} – ${endTime}${shift.label ? ` (${shift.label})` : ""}`;

        // ── Notify only the affected employees (fire-and-forget) ─────────────
        const io = req.app.get("io");
        const { createNotification } = require("./notification.controller");

        await Promise.allSettled(
            affectedUsers.map(async (emp) => {
                // Email
                notifyShiftChanged(emp.email, {
                    employeeName: emp.name,
                    shiftLabel: shiftDisplay,
                    startTime,
                    endTime,
                    graceMinutes: shift.graceMinutes ?? 15,
                    halfDayAfterMinutes: shift.halfDayAfterMinutes ?? 30,
                    changedBy,
                }).catch(err => console.error(`Shift email error for ${emp.email}:`, err));

                // In-app notification
                if (io) {
                    await createNotification(
                        io,
                        emp._id,
                        "🕐 Shift Timing Updated",
                        `Your shift has been changed to ${shiftDisplay} by ${changedBy}.`,
                        "system",
                        {
                            shiftLabel, startTime, endTime,
                            graceMinutes: shift.graceMinutes ?? 15,
                            halfDayAfterMinutes: shift.halfDayAfterMinutes ?? 30
                        }
                    );
                }
            })
        );

        res.status(200).json({
            success: true,
            message: `Shift updated for ${result.modifiedCount} employee(s)`,
            modifiedCount: result.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const getLeaveBalance = async (req, res) => {
    try {
        if (req.user.role === "tl" && !await User.exists({
            _id: req.params.id, reportingTo: req.user._id, role: "employee",
        })) return res.status(403).json({ success: false, message: "Access denied" });
        const user = await User.findById(req.params.id)
            .select("name employeeId leaveBalance");

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        res.json({
            success: true,
            leaveBalance: user.leaveBalance || {
                casual: { total: 12, used: 0 },
                sick: { total: 6, used: 0 },
                earned: { total: 0, used: 0 },
            },
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
}


// Shift reminder email preference
const manageShiftReminder = async (req, res) => {
    try {
        const { shiftReminderEmail } = req.body;
        const user = await User.findByIdAndUpdate(
            req.user._id,
            { shiftReminderEmail },
            { new: true }
        ).select("shiftReminderEmail");
        res.json({ success: true, shiftReminderEmail: user.shiftReminderEmail });
    } catch (err) {
        res.status(500).json({ message: "Failed to update preference" });
    }
};


// ─────────────────────────────────────────────
//  GET ARCHIVED (INACTIVE) EMPLOYEES
//  GET /users/archived
// ─────────────────────────────────────────────
const getArchivedEmployees = async (req, res) => {
    try {
        const roles = ["employee", "tl", "hr", "manager", "superadmin"].filter(
            role => canManageRole(req.user.role, role)
        );
        const users = await User.find({
            status: "inactive",
            role: { $in: roles },
            isDeleted: { $ne: true }
        }).select("_id name email employeeId role department designation status avatar").lean();

        res.status(200).json({ success: true, users });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  GET TERMINATED EMPLOYEES (including soft-deleted)
//  GET /users/terminated
// ─────────────────────────────────────────────
const getTerminatedEmployees = async (req, res) => {
    try {
        const roles = ["employee", "tl", "hr", "manager", "superadmin"].filter(
            role => canManageRole(req.user.role, role)
        );
        const users = await User.find({
            role: { $in: roles },
            $or: [
                { status: "terminated" },
                { isDeleted: true }
            ]
        }).select("_id name email employeeId role department designation status avatar").lean();

        res.status(200).json({ success: true, users });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─────────────────────────────────────────────
//  GET EMPLOYEE FULL HISTORY (for archived/terminated)
//  GET /users/:id/history
// ─────────────────────────────────────────────
const getEmployeeHistory = async (req, res) => {
    try {
        const Attendance = require("../models/attendance.model");
        const Leave = require("../models/leave.model");

        const userId = req.params.id;

        if (req.user.role === "tl" && !await User.exists({ _id: userId, reportingTo: req.user._id })) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }

        const target = await User.findById(userId).select("role").lean();
        if (!target) return res.status(404).json({ success: false, message: "Employee not found" });
        if (req.user.role !== "tl" && !canManageRole(req.user.role, target.role) &&
            userId !== req.user._id.toString()) {
            return res.status(403).json({ success: false, message: "Access denied" });
        }
        const [user, attendance, leaves] = await Promise.all([
            User.findById(userId).select("name email employeeId role department designation status avatar reportingTo joiningDate shift").lean(),
            Attendance.find({ user: userId }).sort({ date: -1 }).lean(),
            Leave.find({ user: userId }).sort({ createdAt: -1 }).lean(),
        ]);

        if (!user) {
            return res.status(404).json({ success: false, message: "Employee not found" });
        }

        // Attendance summary
        const summary = {
            totalPresent: attendance.filter(a => a.status === "present").length,
            totalHalfDay: attendance.filter(a => a.isHalfDay).length,
            totalLate: attendance.filter(a => a.isLate).length,
            totalAbsent: 0, // calculated from grid if needed
            totalLeaves: leaves.filter(l => l.status === "approved").length,
        };

        res.status(200).json({
            success: true,
            user,
            attendance,
            leaves,
            summary
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


module.exports = {
    createUserByHR,
    getUserList,
    getAllUsers,
    getArchivedEmployees,
    getTerminatedEmployees,
    getEmployeeHistory,
    getAllTLs,
    assignTeamToTL,
    getEmployeesByTL,
    unassignEmployeeFromTL,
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
    getSalesUsers,
    uploadEmployeeDocument,
    getEmployeeDocuments,
    verifyEmployeeDocument,
    updateEmployeeShift,
    bulkUpdateShift,
    getLeaveBalance,
    manageShiftReminder
};
