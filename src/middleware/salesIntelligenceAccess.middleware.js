// Match the Sales Intelligence navigation permissions on the server.
const salesIntelligenceAccess = (req, res, next) => {
    const { role, department, designation } = req.user;
    const management = ["hr", "manager", "superadmin"].includes(role);
    const salesSpecialist = role === "employee" && department === "Sales" &&
        ["Business Development Manager", "Business Development Executive"].includes(designation);
    if (management || salesSpecialist) return next();
    return res.status(403).json({ success: false, message: "Sales Intelligence access denied" });
};

module.exports = salesIntelligenceAccess;
