const mongoose = require("mongoose");

const avatarImageSchema = new mongoose.Schema({
    filename: { type: String, required: true, unique: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    content: { type: Buffer, required: true, select: false },
    contentType: { type: String, required: true, enum: ["image/webp"] },
}, { timestamps: true });

module.exports = mongoose.model("AvatarImage", avatarImageSchema);
