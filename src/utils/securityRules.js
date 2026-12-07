const VALID_ROLES = new Set(["employee", "tl", "manager", "hr", "superadmin"]);
const MANAGEMENT_ROLES = new Set(["hr", "manager", "superadmin"]);

const canChangeRole = (actor, target, requestedRole) => {
    const role = String(requestedRole || "").toLowerCase();
    if (!VALID_ROLES.has(role)) return false;
    if (role === target.role) return true;
    return actor.role === "superadmin" && actor._id.toString() !== target._id.toString();
};

const canUpdateReportStatus = (actor) => MANAGEMENT_ROLES.has(actor.role);

const canUploadCapture = ({ actor, capture, hasApprovedDevice }) =>
    Boolean(hasApprovedDevice) &&
    capture.employee.toString() === actor._id.toString() &&
    capture.status === "pending";

module.exports = { canChangeRole, canUpdateReportStatus, canUploadCapture };
