const Announcement = require("../models/announcement.model");
const User = require("../models/user.model");
const { createNotification } = require("./notification.controller");
const { notifyAnnouncement } = require("../services/emailNotify");
const moment = require("moment-timezone");

const ALL_ROLES = ["employee", "tl", "hr", "manager", "superadmin"];

// Accepts array (new) or single string (legacy) → clean lowercase array
const normalizeRoles = (targetRoles, targetRole) => {
    let roles = Array.isArray(targetRoles) ? targetRoles : [];
    if (!roles.length && targetRole) roles = [targetRole];
    roles = roles.map((r) => String(r).toLowerCase());
    return roles.includes("all") ? ["all"] : roles;
};

// Recipients = users matching selected roles OR selected specific users
const buildRecipientQuery = (roles, users = []) => {
    const or = [];
    if (roles.includes("all")) or.push({ role: { $in: ALL_ROLES } });
    else if (roles.length) or.push({ role: { $in: roles } });
    if (users.length) or.push({ _id: { $in: users } });
    if (!or.length) or.push({ role: { $in: ALL_ROLES } });

    return { $or: or, status: "active", isDeleted: { $ne: true } };
};

// Who can SEE an announcement in their feed / unread count
const visibleToUser = (userRole, userId) => ({
    $or: [
        { targetRoles: "all" },
        { targetRoles: userRole },
        { targetUsers: userId },
        // old announcements (created before targetRoles existed)
        { targetRoles: { $exists: false }, targetRole: { $in: ["all", userRole] } },
    ],
});

const isAnnouncementManager = (role) => ["hr", "manager", "superadmin"].includes(role);
const announcementAccess = (req) => isAnnouncementManager(req.user.role)
    ? { _id: req.params.id }
    : {
        _id: req.params.id,
        $and: [
            visibleToUser(req.user.role, req.user._id),
            { $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] },
            ...(req.user.role === "employee" && req.user.joiningDate
                ? [{ createdAt: { $gte: req.user.joiningDate } }] : []),
        ],
    };

// ─── CREATE (HR / Manager) ───────────────────────────────────────────────────
const createAnnouncement = async (req, res) => {
    try {
        const { title, body, targetRole, targetRoles, targetUsers, pinned, important, expiresAt } = req.body;

        if (!title || !body) {
            return res.status(400).json({
                success: false,
                message: "title and body are required",
            });
        }

        let roles = normalizeRoles(targetRoles, targetRole);
        const users = targetUsers || [];
        // nothing selected at all → send to everyone
        if (!roles.length && !users.length) roles = ["all"];

        const announcement = await Announcement.create({
            title,
            body,
            createdBy: req.user._id,
            targetRoles: roles,
            targetUsers: users,
            pinned: pinned || false,
            important: important || false,
            expiresAt: expiresAt || null,
        });

        const populated = await Announcement.findById(announcement._id)
            .populate("createdBy", "name email role");
        res.status(201).json({
            success: true,
            message: "Announcement created",
            announcement: populated,
        });

        // Run notifications and emails AFTER response
        setImmediate(async () => {
            try {
                const io = req.app.get("io");

                const notifTitle = `📢 ${title}`;
                const notifMessage = body?.slice(0, 100);
                const meta = {
                    announcementId: announcement._id,
                };

                // Recipients: selected roles + selected specific users (active only)
                const recipients = await User.find(buildRecipientQuery(roles, users))
                    .select("_id email role name")
                    .lean();

                // Everyone except the person who posted it
                const filteredUsers = recipients.filter(
                    (u) => u._id.toString() !== req.user._id.toString()
                );

                // 1. Socket Updates (Real-time)
                filteredUsers.forEach((u) => {
                    io?.to(`user_${u._id}`).emit("newAnnouncement", populated);
                });

                // 2. Persistent Notifications (DB + Socket)
                await Promise.allSettled(
                    filteredUsers.map((u) =>
                        createNotification(
                            io,
                            u._id,
                            notifTitle,
                            notifMessage,
                            "announcement",
                            meta
                        )
                    )
                );

                // 3. Email Notifications (Sequential for SMTP safety)
                let emailsSent = 0, emailsFailed = 0;
                for (const u of filteredUsers) {
                    try {
                        if (u._id.toString() === req.user._id.toString()) continue;

                        await notifyAnnouncement(u.email, {
                            title,
                            body,
                            postedBy: req.user?.name || "HR",
                        });
                        emailsSent++;

                        // Optional: Small delay to prevent SMTP burst for large lists
                        if (filteredUsers.length > 50) {
                            await new Promise(r => setTimeout(r, 100));
                        }
                    } catch (emailErr) {
                        emailsFailed++;
                        // Keep console.error for genuine failures
                        console.error("Email error for:", u.email, emailErr.message);
                    }
                }
                console.log(`Announcement ${announcement._id}: ${emailsSent} email(s) sent, ${emailsFailed} failed, ${filteredUsers.length} total recipients`);
            } catch (err) {
                console.error(
                    `Announcement background task failed for announcement ${announcement._id}:`,
                    err
                );
            }
        });

        return;

    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─── GET ALL (filtered by role + joining date) ──────────────────────────────
const getAnnouncements = async (req, res) => {
    try {
        const userRole = req.user.role;
        const userId = req.user._id;

        // Get full user data
        const user = await User.findById(userId).select("joiningDate role");

        const filter = {
            $and: [
                visibleToUser(userRole, userId),
                {
                    $or: [
                        { expiresAt: null },
                        { expiresAt: { $gt: new Date() } },
                    ],
                },
            ],
        };

        // ✅ Employees should only see announcements
        // created AFTER their joining date
        if (
            user?.joiningDate &&
            user.role === "employee"
        ) {
            filter.$and.push({
                createdAt: {
                    $gte: new Date(user.joiningDate),
                },
            });
        }

        const announcements = await Announcement.find(filter)
            .populate("createdBy", "name role")
            .sort({ pinned: -1, createdAt: -1 });

        const withRead = announcements.map((a) => ({
            ...a.toObject(),
            isRead: a.readBy.some(
                (id) => id.toString() === req.user._id.toString()
            ),
        }));

        res.status(200).json({
            success: true,
            count: withRead.length,
            announcements: withRead,
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message,
        });
    }
};

// ─── GET ALL FOR HR (no filter, includes expired) ────────────────────────────
const getAllAnnouncementsHR = async (req, res) => {
    try {
        const announcements = await Announcement.find()
            .populate("createdBy", "name email role")
            .sort({ pinned: -1, createdAt: -1 });

        res.status(200).json({
            success: true,
            count: announcements.length,
            announcements,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── GET SINGLE ──────────────────────────────────────────────────────────────
const getSingleAnnouncement = async (req, res) => {
    try {
        const announcement = await Announcement.findOne(announcementAccess(req))
            .populate("createdBy", "name email role")
            .populate("readBy", "name email role");

        if (!announcement) {
            return res.status(404).json({
                success: false,
                message: "Announcement not found",
            });
        }

        if (!isAnnouncementManager(req.user.role)) {
            const publicAnnouncement = announcement.toObject();
            delete publicAnnouncement.readBy;
            delete publicAnnouncement.targetUsers;
            return res.json({ success: true, announcement: publicAnnouncement });
        }

        // Recipients are computed the same way as when the announcement was sent
        let roles = normalizeRoles(announcement.targetRoles);
        const targetUserIds = announcement.targetUsers || [];
        if (!roles.length && !targetUserIds.length) {
            // old announcement → fall back to the legacy single role
            roles = normalizeRoles([], announcement.targetRole || "all");
        }

        const creatorId = announcement.createdBy?._id?.toString();

        // Recipients exclude the poster (they never receive their own announcement)
        const allUsers = (
            await User.find(buildRecipientQuery(roles, targetUserIds), "name role")
        ).filter((u) => u._id.toString() !== creatorId);

        const recipientIds = new Set(allUsers.map((u) => u._id.toString()));

        const uniqueReadMap = new Map();
        announcement.readBy.forEach((u) => {
            if (u && recipientIds.has(u._id.toString())) {
                uniqueReadMap.set(u._id.toString(), u);
            }
        });

        const uniqueRead = Array.from(uniqueReadMap.values());
        const readIds = uniqueRead.map((u) => u._id.toString());

        const notRead = allUsers.filter((u) => !readIds.includes(u._id.toString()));

        res.json({
            success: true,
            announcement,
            analytics: {
                read: uniqueRead,
                notRead,
                total: allUsers.length,
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── MARK AS READ ────────────────────────────────────────────────────────────
const markAsRead = async (req, res) => {
    try {
        const announcement = await Announcement.findOne(announcementAccess(req));

        if (!announcement) {
            return res.status(404).json({
                success: false,
                message: "Announcement not found",
            });
        }

        if (!announcement.readBy.some(
            (id) => id.toString() === req.user._id.toString()
        )) {
            announcement.readBy.push(req.user._id);
            await announcement.save();
        }

        res.status(200).json({ success: true, message: "Marked as read" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── UPDATE (HR / Manager) ───────────────────────────────────────────────────
const updateAnnouncement = async (req, res) => {
    try {
        const { title, body, targetRole, targetRoles, targetUsers, pinned, important, expiresAt } = req.body;

        const announcement = await Announcement.findById(req.params.id);

        if (!announcement) {
            return res.status(404).json({
                success: false,
                message: "Announcement not found",
            });
        }

        if (title !== undefined) announcement.title = title;
        if (body !== undefined) announcement.body = body;
        if (targetRoles !== undefined || targetRole !== undefined) {
            announcement.targetRoles = normalizeRoles(targetRoles, targetRole);
        }
        if (targetUsers !== undefined) announcement.targetUsers = targetUsers;
        if (!announcement.targetRoles?.length && !announcement.targetUsers?.length) {
            announcement.targetRoles = ["all"];
        }
        if (pinned !== undefined) announcement.pinned = pinned;
        if (important !== undefined) announcement.important = important;
        if (expiresAt !== undefined) announcement.expiresAt = expiresAt;

        await announcement.save();

        const populated = await Announcement.findById(announcement._id)
            .populate("createdBy", "name email role");

        res.status(200).json({
            success: true,
            message: "Announcement updated",
            announcement: populated,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── DELETE (HR / Manager) ───────────────────────────────────────────────────
const deleteAnnouncement = async (req, res) => {
    try {
        const announcement = await Announcement.findByIdAndDelete(req.params.id);

        if (!announcement) {
            return res.status(404).json({
                success: false,
                message: "Announcement not found",
            });
        }

        res.status(200).json({ success: true, message: "Announcement deleted" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── GET UNREAD COUNT ────────────────────────────────────────────────────────
const getUnreadCount = async (req, res) => {
    try {
        const userRole = req.user.role;
        const userId = req.user._id;

        const count = await Announcement.countDocuments({
            $and: [
                visibleToUser(userRole, userId),
                { readBy: { $ne: userId } },
                {
                    $or: [
                        { expiresAt: null },
                        { expiresAt: { $gt: new Date() } },
                    ],
                },
            ],
        });

        res.status(200).json({ success: true, unreadCount: count });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    createAnnouncement,
    getAnnouncements,
    getAllAnnouncementsHR,
    getSingleAnnouncement,
    markAsRead,
    updateAnnouncement,
    deleteAnnouncement,
    getUnreadCount,
};
