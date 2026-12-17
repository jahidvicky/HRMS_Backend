const mongoose = require("mongoose");


const attendanceSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },

        date: {
            type: Date,
            required: true,
        },
        dateString: {
            type: String,
            index: true,
        },

        punchIn: {
            type: Date,
            default: null,
        },

        punchOut: {
            type: Date,
            default: null,
        },

        workHours: {
            type: Number,
            default: 0,
        },

        lateMinutes: {
            type: Number,
            default: 0,
        },

        eightHourPassUsed: {
            type: Boolean,
            default: false,
        },

        isLate: {
            type: Boolean,
            default: false,
        },

        isHalfDay: {
            type: Boolean,
            default: false,
        },

        isShortLeave: {
            type: Boolean,
            default: false,
        },

        status: {
            type: String,
            enum: ["present", "absent", "half-day", "short-leave"],
            default: "present",
        },

        isOverridden: {
            type: Boolean,
            default: false,
        },

        overriddenBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },

        location: {
            lat: Number,
            lng: Number,
            accuracy: Number,
        },
        deviceId: {
            type: String,
            default: "",
        },
        // Hardware identity sent by Electron agent at punch-in time
        deviceUUID: {
            type: String,
            default: "",
        },
        productId: {
            type: String,
            default: "",
        },
        wifiSSID: {
            type: String,
            default: "",
        },
        isMockLocation: {
            type: Boolean,
            default: false,
        },
        breakTime: {
            type: Number,
            default: 0,
        },
        overtime: {
            type: Number,
            default: 0,
        },
        isOfflinePunch: {
            type: Boolean,
            default: false,
        },
        verifiedBy: {
            type: String,
            enum: [
                "ip",
                "location",
                "gps",
                "offline",
                "device",
            ],
            default: "location",
        },

        clientIP: {
            type: String,
            default: "",
        },
        syncedAt: {
            type: Date,
            default: null,
        },
        shiftEndReminderSent: {
            type: Boolean,
            default: false,
        },
        shiftEndedNotificationSent: {
            type: Boolean,
            default: false,
        },
        mpoFlag: {
            type: Boolean,
            default: false,
        },
        mpoDetectedAt: {
            type: Date,
            default: null,
        },
        mpoResolved: {
            type: Boolean,
            default: false,
        },
        halfDayReason: {
            type: String,
            default: "",
        },
    },
    {
        timestamps: true,
    }
);

attendanceSchema.index({
    user: 1,
    date: 1
});

attendanceSchema.index(
    {
        user: 1,
        dateString: 1
    },
    {
        unique: true
    }
);

attendanceSchema.index({
    user: 1,
    isLate: 1,
    date: 1
});

attendanceSchema.index({
    user: 1,
    createdAt: -1
});

module.exports = mongoose.model("Attendance", attendanceSchema);
