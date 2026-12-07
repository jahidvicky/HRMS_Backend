const mongoose = require("mongoose");

const authAttemptSchema = new mongoose.Schema(
    {
        _id: {
            type: String,
            required: true,
        },

        attempts: {
            type: Number,
            default: 0,
            min: 0,
        },

        expiresAt: {
            type: Date,
            required: true,
        },
    },
    {
        timestamps: true,
        versionKey: false,
    }
);

// Automatically remove expired security records
authAttemptSchema.index(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
);

module.exports = mongoose.model(
    "AuthAttempt",
    authAttemptSchema
);