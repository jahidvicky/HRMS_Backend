const sharp = require("sharp");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const AvatarImage = require("../models/avatarImage.model");

const normalizeImage = async (input) => {
    const image = sharp(input, { limitInputPixels: 25_000_000, animated: false });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp", "gif"].includes(metadata.format)) {
        const error = new Error("Please upload a valid image");
        error.status = 400;
        throw error;
    }
    return image.rotate().resize(512, 512, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 85 }).toBuffer();
};

const storeAvatar = async (owner, input) => {
    const content = await normalizeImage(input);
    const filename = `${randomUUID()}.webp`;
    await AvatarImage.create({ owner, filename, content, contentType: "image/webp" });
    return `/uploads/avatars/${filename}`;
};

// Preserve existing URLs when their files are still present on the server.
const migrateLegacyAvatars = async () => {
    const User = require("../models/user.model");
    const directory = path.resolve(__dirname, "../../uploads/avatars");
    let migrated = 0;
    let unavailable = 0;
    for await (const user of User.find({ avatar: /^\/uploads\/avatars\// }).select("_id avatar").lean().cursor()) {
        const filename = user.avatar.slice("/uploads/avatars/".length);
        if (!/^[a-z0-9_.-]+$/i.test(filename) || filename === "." || filename === "..") continue;
        try {
            if (await AvatarImage.exists({ filename })) continue;
            const content = await normalizeImage(await fs.readFile(path.join(directory, filename)));
            await AvatarImage.updateOne({ filename }, {
                $setOnInsert: { owner: user._id, content, contentType: "image/webp" },
            }, { upsert: true });
            migrated++;
        } catch (error) {
            if (error.code !== 11000) unavailable++;
        }
    }
    return { migrated, unavailable };
};

const serveAvatar = async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (!/^\/[a-z0-9_.-]+$/i.test(req.path)) return next();
    try {
        const image = await AvatarImage.findOne({ filename: req.path.slice(1) }).select("+content contentType").lean();
        if (!image) return next();
        res.set({
            "Content-Type": image.contentType,
            "Cross-Origin-Resource-Policy": "cross-origin",
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "public, max-age=86400, immutable",
        });
        const content = Buffer.isBuffer(image.content) ? image.content : Buffer.from(image.content.buffer);
        return res.send(content);
    } catch (error) {
        next(error);
    }
};

module.exports = { storeAvatar, serveAvatar, migrateLegacyAvatars, normalizeImage };
