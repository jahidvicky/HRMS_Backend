const path = require("path");
const jwt = require("jsonwebtoken");

const ROOT = path.resolve(__dirname, "../../uploads");
const BUCKETS = new Set(["documents", "daily-reports", "tickets", "assets", "leave-documents"]);
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const makePrivateFileUrl = (userId, storedPath, bucket) => {
    if (!storedPath || !BUCKETS.has(bucket)) return storedPath || "";
    const filename = path.basename(String(storedPath).replace(/\\/g, "/"));
    if (!filename || filename === "." || filename === "..") return "";
    const token = jwt.sign(
        { scope: "private-upload", bucket, filename, sub: userId.toString() },
        process.env.JWT_SECRET,
        { expiresIn: "5m", issuer: "hrms", audience: "private-files" }
    );
    return `/api/private-files/${bucket}/${encodeURIComponent(filename)}?token=${encodeURIComponent(token)}`;
};

// Authenticated in-app document viewing avoids expiring query-string tokens.
const serveOwnedEmployeeDocument = async (req, res) => {
    try {
        const { type, otherId } = req.params;
        const User = require("../models/user.model");
        const owner = await User.findById(req.user._id).select("+documents status").lean();
        if (!owner || owner.status !== "active") return res.status(401).json({ success: false, message: "Account is not active" });

        const allowedTypes = new Set(["aadhaar", "pan", "passbook"]);
        let document = null;
        if (type === "other" && otherId) {
            document = (owner.documents?.others || []).find(item => item._id?.toString() === otherId);
        } else if (allowedTypes.has(type)) {
            document = owner.documents?.[type];
        }
        if (!document?.url) return res.status(404).json({ success: false, message: "Document not found" });

        const storedPath = String(document.url).replace(/\\/g, "/");
        const filename = path.basename(storedPath);
        if (!storedPath.startsWith("/uploads/documents/") || !filename || filename === "." || filename === "..") {
            return res.status(404).json({ success: false, message: "Document path is invalid" });
        }
        const directory = path.resolve(ROOT, "documents");
        const filePath = path.resolve(directory, filename);
        if (!filePath.startsWith(`${directory}${path.sep}`)) return res.status(404).end();

        const extension = path.extname(filename).toLowerCase();
        const contentType = ({ ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" })[extension];
        if (!contentType) return res.status(415).json({ success: false, message: "This document format cannot be previewed" });
        res.set({
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
            "Content-Type": contentType,
        });
        return res.sendFile(filePath, error => {
            if (error && !res.headersSent) res.status(error.statusCode || 404).end();
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not open document" });
    }
};

const servePrivateFile = async (req, res) => {
    try {
        const { bucket, filename } = req.params;
        const decodedName = decodeURIComponent(filename);
        if (!BUCKETS.has(bucket) || path.basename(decodedName) !== decodedName || decodedName.includes("/") || decodedName.includes("\\")) {
            return res.status(404).end();
        }
        const claims = jwt.verify(req.query.token || "", process.env.JWT_SECRET, {
            issuer: "hrms",
            audience: "private-files",
        });
        if (claims.scope !== "private-upload" || claims.bucket !== bucket || claims.filename !== decodedName) {
            return res.status(403).json({ success: false, message: "File access denied" });
        }

        const User = require("../models/user.model");
        const DailyReport = require("../models/dailyReports.model");
        const Ticket = require("../models/ticket.model");
        const EmployeeAssetRecord = require("../models/employeeAssetRecord.model");
        const Leave = require("../models/leave.model");
        const userId = claims.sub;
        const privileged = await User.findById(userId).select("role status");
        if (!privileged || privileged.status !== "active") return res.status(401).end();
        const isAdmin = ["hr", "manager", "superadmin"].includes(privileged.role);
        let allowed = false;

        if (bucket === "documents") {
            const owner = await User.findOne({ _id: userId, $or: [
                { "documents.aadhaar.url": { $regex: `${escapeRegex(decodedName)}$` } },
                { "documents.pan.url": { $regex: `${escapeRegex(decodedName)}$` } },
                { "documents.passbook.url": { $regex: `${escapeRegex(decodedName)}$` } },
                { "documents.others.url": { $regex: `${escapeRegex(decodedName)}$` } },
            ] }).select("_id");
            allowed = !!owner || (isAdmin && !!await User.findOne({ $or: [
                { "documents.aadhaar.url": { $regex: `${escapeRegex(decodedName)}$` } },
                { "documents.pan.url": { $regex: `${escapeRegex(decodedName)}$` } },
                { "documents.passbook.url": { $regex: `${escapeRegex(decodedName)}$` } },
                { "documents.others.url": { $regex: `${escapeRegex(decodedName)}$` } },
            ] }).select("_id"));
        } else if (bucket === "daily-reports") {
            const report = await DailyReport.findOne({ file: { $regex: `${decodedName}$` } }).select("user");
            allowed = !!report && (report.user.toString() === userId || isAdmin);
        } else if (bucket === "tickets") {
            const ticket = await Ticket.findOne({ "attachments.url": { $regex: `${decodedName}$` } }).select("user assignedTo");
            allowed = !!ticket && (ticket.user.toString() === userId || ticket.assignedTo?.toString() === userId || isAdmin);
        } else if (bucket === "assets") {
            const record = await EmployeeAssetRecord.findOne({ "assets.photoUrl": { $regex: `${decodedName}$` } }).select("employee");
            allowed = !!record && (record.employee.toString() === userId || isAdmin);
        }
        if (bucket === "leave-documents") {
            const leave = await Leave.findOne({
                $or: [
                    { "medicalCertificate.fileUrl": { $regex: `${escapeRegex(decodedName)}$` } },
                    { attachment: { $regex: `${escapeRegex(decodedName)}$` } },
                ],
            }).select("user");
            if (leave) {
                allowed = leave.user.toString() === userId || isAdmin;
                if (!allowed && privileged.role === "tl") {
                    const owner = await User.findById(leave.user).select("reportingTo");
                    allowed = owner?.reportingTo?.toString() === userId;
                }
            }
        }

        if (!allowed) return res.status(403).json({ success: false, message: "File access denied" });

        const filePath = path.resolve(ROOT, bucket, decodedName);
        if (!filePath.startsWith(`${path.resolve(ROOT, bucket)}${path.sep}`)) return res.status(404).end();
        res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
        if ([".pdf", ".svg"].includes(path.extname(decodedName).toLowerCase())) {
            res.set("Content-Disposition", "attachment");
        }
        return res.sendFile(filePath, (err) => {
            if (err && !res.headersSent) res.status(err.statusCode || 404).end();
        });
    } catch (error) {
        return res.status(error.name === "TokenExpiredError" ? 401 : 403).json({ success: false, message: "File access token is invalid or expired" });
    }
};

module.exports = { makePrivateFileUrl, servePrivateFile, serveOwnedEmployeeDocument };
