const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { randomUUID } = require("crypto");

// Pass a destination folder — defaults to "uploads/misc/" if not provided
const createUpload = (folder = "uploads/misc/") => {
    // Auto-create the folder if it doesn't exist
    if (!fs.existsSync(folder)) {
        fs.mkdirSync(folder, { recursive: true });
    }

    const storage = multer.diskStorage({
        destination: (req, file, cb) => {
            cb(null, folder);
        },
        filename: (req, file, cb) => {
            const ext = path.extname(file.originalname).toLowerCase();
            cb(null, `${randomUUID()}${ext}`);
        },
    });

    const fileFilter = (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const imageTypes = new Map([[".jpg", "image/jpeg"], [".jpeg", "image/jpeg"], [".png", "image/png"], [".gif", "image/gif"], [".webp", "image/webp"]]);
        if (imageTypes.get(ext) === file.mimetype) {
            return cb(null, true);
        }

        if (ext === ".pdf" && file.mimetype === "application/pdf") {
            return cb(null, true);
        }

        cb(new Error("Only image and PDF files are allowed"), false);
    };

    return multer({
        storage,
        limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
        fileFilter,
    });
};

// ─────────────────────────────────────────────
// Pre-configured uploaders for each module
// ─────────────────────────────────────────────
const uploadAvatar = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        if (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
            return cb(null, true);
        }
        cb(new Error("Only image files are allowed for profile photos"));
    },
});
const uploadDailyReport = createUpload("uploads/daily-reports/");
const uploadTicket = createUpload("uploads/tickets/");
const uploadAssetsImage = createUpload("uploads/assets/");
const uploadDocuments = createUpload("uploads/documents/");
const uploadLeaveDocument = createUpload("uploads/leave-documents/");

module.exports = {
    uploadAvatar,
    uploadDailyReport,
    uploadTicket,
    uploadAssetsImage,
    uploadDocuments,
    uploadLeaveDocument,
};
