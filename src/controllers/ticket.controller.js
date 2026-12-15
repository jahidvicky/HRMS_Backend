const Ticket = require("../models/ticket.model");
const User = require("../models/user.model");
const { createNotification, broadcastNotification } = require("./notification.controller");
const { makePrivateFileUrl } = require("../utils/privateFiles");
const { notifyHelpdeskTicketForReview } = require("../services/emailNotify");
const { sendRequestEmailToReviewers } = require("../services/requestEmailNotifications");
const { isDirectReport } = require("../utils/accountAccess");

const canAccessTicket = async (actor, ticket) => {
    if (["hr", "manager", "superadmin"].includes(actor.role)) return true;
    const ownerId = ticket.user?._id || ticket.user;
    const assignedId = ticket.assignedTo?._id || ticket.assignedTo;
    if (ownerId?.toString() === actor._id.toString()) return true;
    if (actor.role !== "tl") return false;
    if (assignedId?.toString() === actor._id.toString()) return true;
    return Boolean(ownerId && await isDirectReport(actor._id, ownerId));
};

const secureTicket = (ticket, userId) => {
    const result = ticket?.toObject ? ticket.toObject() : { ...ticket };
    result.attachments = (result.attachments || []).map((attachment) => ({
        ...attachment,
        url: makePrivateFileUrl(userId, attachment.url, "tickets"),
    }));
    return result;
};

const createTicket = async (req, res) => {
    try {
        const { title, description, category, priority } = req.body;

        if (!title || !description) {
            return res.status(400).json({
                success: false,
                message: "title and description are required",
            });
        }

        const attachments = req.files?.map((f) => ({
            url: `/uploads/tickets/${f.filename}`,
            originalName: f.originalname,
            mimetype: f.mimetype,
        })) || [];

        const ticket = await Ticket.create({
            user: req.user._id,
            title,
            description,
            category: category || "other",
            priority: priority || "medium",
            attachments
        });


        const populated = await Ticket.findById(ticket._id)
            .populate("user", "name email employeeId");

        // ── Notify HR & managers about new ticket ──
        try {
            const io = req.app.get("io");
            await broadcastNotification(
                io,
                ["hr", "manager", "superadmin"],
                `New Ticket: ${title}`,
                `${populated.user.name} raised a helpdesk ticket`,
                "ticket_replied",
                { ticketId: ticket._id }
            );
        } catch (notifErr) {
            console.error("createTicket notification error:", notifErr.message);
        }

        // Notify active HR and the submitter's active assigned TL by email.
        void sendRequestEmailToReviewers({
            employeeId: req.user._id,
            sendEmail: notifyHelpdeskTicketForReview,
            eventName: "Helpdesk ticket",
            details: {
                ticketId: populated.ticketId || ticket.ticketId,
                title: populated.title,
                description: populated.description,
                category: populated.category,
                priority: populated.priority,
                attachments: (populated.attachments || []).map((attachment) => attachment.originalName),
            },
        });

        res.status(201).json({
            success: true,
            message: "Ticket raised successfully",
            ticket: secureTicket(populated, req.user._id),
        });
    } catch (error) {
        console.error("═══ createTicket ERROR ═══", error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── GET MY TICKETS (Employee) ───────────────────────────────────────────────
const getMyTickets = async (req, res) => {
    try {
        const { status, category } = req.query;

        const filter = { user: req.user._id };
        if (status) filter.status = status;
        if (category) filter.category = category;

        const tickets = await Ticket.find(filter)
            .populate("assignedTo", "name email")
            .populate("replies.sentBy", "name role")
            .sort({ createdAt: -1 });

        res.status(200).json({
            success: true,
            count: tickets.length,
            tickets: tickets.map((ticket) => secureTicket(ticket, req.user._id)),
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── GET ALL TICKETS (HR / Admin) ────────────────────────────────────────────
const getAllTickets = async (req, res) => {
    try {
        const { status, category, priority } = req.query;

        const filter = {};
        if (status) filter.status = status;
        if (category) filter.category = category;
        if (priority) filter.priority = priority;

        const tickets = await Ticket.find(filter)
            .populate("user", "name email employeeId")
            .populate("assignedTo", "name email")
            .populate("replies.sentBy", "name role")
            .populate("resolvedBy", "name email")
            .sort({ createdAt: -1 });

        res.status(200).json({
            success: true,
            count: tickets.length,
            tickets: tickets.map((ticket) => secureTicket(ticket, req.user._id)),
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── GET SINGLE TICKET ───────────────────────────────────────────────────────
const getSingleTicket = async (req, res) => {
    try {
        const ticket = await Ticket.findById(req.params.id)
            .populate("user", "name email employeeId")
            .populate("assignedTo", "name email")
            .populate("replies.sentBy", "name role")
            .populate("resolvedBy", "name email");

        if (!ticket) {
            return res.status(404).json({
                success: false,
                message: "Ticket not found",
            });
        }

        if (!await canAccessTicket(req.user, ticket)) {
            return res.status(403).json({
                success: false,
                message: "Access denied",
            });
        }

        res.status(200).json({ success: true, ticket: secureTicket(ticket, req.user._id) });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── ADD REPLY to ticket (Both employee & HR can reply) ──────────────────────
const addReply = async (req, res) => {
    try {
        const { message } = req.body;

        if (!message || !message.trim()) {
            return res.status(400).json({
                success: false,
                message: "Reply message is required",
            });
        }

        const ticket = await Ticket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({
                success: false,
                message: "Ticket not found",
            });
        }

        if (!await canAccessTicket(req.user, ticket)) {
            return res.status(403).json({
                success: false,
                message: "Access denied",
            });
        }

        const isStaff = ["hr", "manager", "tl", "superadmin"].includes(req.user.role);

        ticket.replies.push({
            message: message.trim(),
            sentBy: req.user._id,
            isStaff,
        });

        // Auto move to in-progress when HR replies first time
        if (isStaff && ticket.status === "open") {
            ticket.status = "in-progress";
        }

        await ticket.save();

        const populated = await Ticket.findById(ticket._id)
            .populate("user", "name email employeeId")
            .populate("assignedTo", "name email")
            .populate("replies.sentBy", "name role");

        // ── Notify the other party ──
        try {
            const io = req.app.get("io");

            if (isStaff) {
                // Staff replied → notify the ticket owner
                await createNotification(
                    io,
                    ticket.user,
                    `Reply on your ticket`,
                    `Staff replied to: "${ticket.title}"`,
                    "ticket_replied",
                    { ticketId: ticket._id }
                );
            } else {
                // Employee replied → notify HR & managers
                await broadcastNotification(
                    io,
                    ["hr", "manager", "superadmin"],
                    `Employee replied on ticket`,
                    `New reply on: "${ticket.title}"`,
                    "ticket_replied",
                    { ticketId: ticket._id }
                );
            }
        } catch (notifErr) {
            console.error("addReply notification error:", notifErr.message);
        }

        res.status(200).json({
            success: true,
            message: "Reply added",
            ticket: populated,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── UPDATE TICKET STATUS (HR / Admin) ───────────────────────────────────────
const updateTicketStatus = async (req, res) => {
    try {
        const { status, assignedTo } = req.body;

        const ticket = await Ticket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({
                success: false,
                message: "Ticket not found",
            });
        }

        if (status) {
            ticket.status = status;

            if (status === "resolved") {
                ticket.resolvedAt = new Date();
                ticket.resolvedBy = req.user._id;
            }

            if (status === "closed") {
                ticket.closedAt = new Date();
            }
        }

        if (assignedTo !== undefined) {
            ticket.assignedTo = assignedTo || null;
        }

        await ticket.save();

        const populated = await Ticket.findById(ticket._id)
            .populate("user", "name email employeeId")
            .populate("assignedTo", "name email")
            .populate("replies.sentBy", "name role")
            .populate("resolvedBy", "name email");

        // ── Notify employee if resolved or closed ──
        try {
            if (status === "resolved" || status === "closed") {
                const io = req.app.get("io");
                await createNotification(
                    io,
                    ticket.user,
                    status === "resolved" ? "Ticket Resolved" : "Ticket Closed",
                    status === "resolved"
                        ? `Your ticket "${ticket.title}" has been resolved`
                        : `Your ticket "${ticket.title}" has been closed`,
                    status === "resolved" ? "ticket_resolved" : "ticket_replied",
                    { ticketId: ticket._id }
                );
            }
        } catch (notifErr) {
            console.error("updateTicketStatus notification error:", notifErr.message);
        }

        res.status(200).json({
            success: true,
            message: "Ticket updated",
            ticket: populated,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};


// ─── CLOSE TICKET (Employee — close their own resolved ticket) ───────────────
const closeTicket = async (req, res) => {
    try {
        const ticket = await Ticket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({
                success: false,
                message: "Ticket not found",
            });
        }

        if (ticket.user.toString() !== req.user._id.toString()) {
            return res.status(403).json({
                success: false,
                message: "Not your ticket",
            });
        }

        ticket.status = "closed";
        ticket.closedAt = new Date();
        await ticket.save();

        res.status(200).json({
            success: true,
            message: "Ticket closed",
            ticket,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── DELETE TICKET (HR / Admin only) ─────────────────────────────────────────
const deleteTicket = async (req, res) => {
    try {
        const ticket = await Ticket.findByIdAndDelete(req.params.id);

        if (!ticket) {
            return res.status(404).json({
                success: false,
                message: "Ticket not found",
            });
        }

        res.status(200).json({
            success: true,
            message: "Ticket deleted",
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── GET TICKET STATS (HR Dashboard) ─────────────────────────────────────────
const getTicketStats = async (req, res) => {
    try {
        const total = await Ticket.countDocuments();
        const open = await Ticket.countDocuments({ status: "open" });
        const inProgress = await Ticket.countDocuments({ status: "in-progress" });
        const resolved = await Ticket.countDocuments({ status: "resolved" });
        const closed = await Ticket.countDocuments({ status: "closed" });
        const critical = await Ticket.countDocuments({ priority: "critical", status: { $nin: ["resolved", "closed"] } });

        res.status(200).json({
            success: true,
            stats: { total, open, inProgress, resolved, closed, critical },
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    createTicket,
    getMyTickets,
    getAllTickets,
    getSingleTicket,
    addReply,
    updateTicketStatus,
    closeTicket,
    deleteTicket,
    getTicketStats,
};
