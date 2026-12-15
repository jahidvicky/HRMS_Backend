const User = require("../models/user.model");

const manageableRoles = {
    hr: ["employee", "tl"],
    manager: ["employee", "tl", "hr"],
    superadmin: ["employee", "tl", "hr", "manager", "superadmin"],
};

const canManageRole = (actorRole, targetRole) =>
    Boolean(manageableRoles[actorRole]?.includes(targetRole));

// Apply before upload middleware as well as before writes.
const requireManageableUser = (parameter = "id") => async (req, res, next) => {
    try {
        const target = await User.findById(req.params[parameter]).select("role");
        if (!target) return res.status(404).json({ success: false, message: "User not found" });
        if (!canManageRole(req.user.role, target.role)) {
            return res.status(403).json({ success: false, message: "Cannot manage this account" });
        }
        next();
    } catch (error) {
        if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid user ID" });
        next(error);
    }
};

const isDirectReport = (tlId, userId) =>
    User.exists({ _id: userId, reportingTo: tlId, role: "employee" });

module.exports = { canManageRole, requireManageableUser, isDirectReport };
