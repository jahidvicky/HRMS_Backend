const User = require("../models/user.model");
const { makePrivateFileUrl } = require("../utils/privateFiles");
const {
    notifyLeaveRequestForReview,
    notifyLeaveWithdrawnForReview,
} = require("./emailNotify");

const HR_NOTIFICATION_EMAIL = "hr@worldweblogic.com";

const validEmail = (value) =>
    typeof value === "string" &&
    value.trim().length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const getEmployeeReviewContext = async (employeeId) => {
    const employee = await User.findById(employeeId)
        .select("name employeeId role reportingTo leaveBalance")
        .lean();

    if (!employee) return { employee: null, recipients: [] };

    const reviewerQuery = {
        status: "active",
        isDeleted: { $ne: true },
        $or: [
            { role: "hr" },
            ...(employee.reportingTo
                ? [{ _id: employee.reportingTo, role: "tl" }]
                : []),
        ],
    };

    const reviewers = await User.find(reviewerQuery).select("_id email role").lean();
    const recipientsByEmail = new Map();

    // Always route HR copies to the configured active HR mailbox. Keep an
    // active HR user ID when available for private supporting-document links.
    const hrUser = reviewers.find((reviewer) => reviewer.role === "hr");
    recipientsByEmail.set(HR_NOTIFICATION_EMAIL.toLowerCase(), {
        id: hrUser?._id || null,
        email: HR_NOTIFICATION_EMAIL,
    });

    for (const reviewer of reviewers) {
        if (reviewer.role !== "tl") continue;
        const email = reviewer.email?.trim();
        if (validEmail(email) && !recipientsByEmail.has(email.toLowerCase())) {
            recipientsByEmail.set(email.toLowerCase(), { id: reviewer._id, email });
        }
    }
    const recipients = [...recipientsByEmail.values()];

    return { employee, recipients };
};

const getLeaveBalanceSnapshot = (leaveBalance = {}, leaveType) => {
    const key = leaveType === "short-leave" ? "shortLeave" : leaveType;
    const balance = leaveBalance[key] || {};
    const total = key === "shortLeave" ? 1 : Number(balance.total ?? 0);
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    const isNewShortLeaveMonth = key === "shortLeave" && (
        (balance.lastGrantedYear || currentYear) < currentYear ||
        (
            (balance.lastGrantedYear || currentYear) === currentYear &&
            (balance.lastGrantedMonth || currentMonth) < currentMonth
        )
    );
    const used = isNewShortLeaveMonth ? 0 : Number(balance.used ?? 0);
    const available = Math.max(0, total - used);

    return { total, used, available };
};

const sendRequestEmailToReviewers = async ({ employeeId, sendEmail, details, eventName }) => {
    try {
        const { employee, recipients } = await getEmployeeReviewContext(employeeId);
        if (!employee) {
            console.error(`[${eventName}] Email skipped: submitting employee no longer exists`);
            return;
        }
        if (recipients.length === 0) {
            console.error(`[${eventName}] Email skipped: no configured HR mailbox or assigned TL has a valid email`);
            return;
        }

        const payload = {
            employeeName: employee.name || "Employee",
            employeeId: employee.employeeId || "—",
            ...(typeof details === "function" ? details(employee, null) : details),
        };
        const results = await Promise.allSettled(
            recipients.map((recipient) => {
                const recipientPayload = typeof details === "function"
                    ? {
                        employeeName: employee.name || "Employee",
                        employeeId: employee.employeeId || "—",
                        ...details(employee, recipient.id),
                    }
                    : payload;
                return sendEmail(recipient.email, recipientPayload);
            })
        );

        results.forEach((result) => {
            if (result.status === "rejected" || result.value === false) {
                console.error(
                    `[${eventName}] Email delivery failed:`,
                    result.status === "rejected"
                        ? result.reason?.message || "send rejected"
                        : "mail transport returned false"
                );
            }
        });
    } catch (error) {
        console.error(`[${eventName}] Could not prepare or send reviewer emails:`, error.message);
    }
};

const notifyLeaveReviewers = (employeeId, leave) =>
    sendRequestEmailToReviewers({
        employeeId,
        eventName: "Leave request",
        sendEmail: notifyLeaveRequestForReview,
        details: (employee, reviewerId) => ({
            leaveType: leave.type,
            fromDate: leave.fromDate,
            toDate: leave.toDate,
            days: leave.days ?? leave.totalDays,
            duration: leave.duration,
            halfDaySession: leave.halfDaySession,
            reason: leave.reason,
            attachmentName: leave.medicalCertificate?.fileName,
            attachmentUrl: reviewerId && leave.medicalCertificate?.fileUrl
                ? makePrivateFileUrl(reviewerId, leave.medicalCertificate.fileUrl, "leave-documents")
                : "",
            leaveBalance: getLeaveBalanceSnapshot(employee.leaveBalance, leave.type),
        }),
    });

const notifyLeaveUpdatedReviewers = (employeeId, leave) =>
    sendRequestEmailToReviewers({
        employeeId,
        eventName: "Updated leave request",
        sendEmail: (to, details) => notifyLeaveRequestForReview(to, {
            ...details,
            noticeType: "Updated Leave Request",
        }),
        details: (employee, reviewerId) => ({
            leaveType: leave.type,
            fromDate: leave.fromDate,
            toDate: leave.toDate,
            days: leave.totalDays,
            duration: leave.duration,
            halfDaySession: leave.halfDaySession,
            reason: leave.reason,
            attachmentName: leave.medicalCertificate?.fileName,
            attachmentUrl: reviewerId && leave.medicalCertificate?.fileUrl
                ? makePrivateFileUrl(reviewerId, leave.medicalCertificate.fileUrl, "leave-documents")
                : "",
            leaveBalance: getLeaveBalanceSnapshot(employee.leaveBalance, leave.type),
        }),
    });

const notifyLeaveWithdrawnReviewers = (employeeId, leave) =>
    sendRequestEmailToReviewers({
        employeeId,
        eventName: "Withdrawn leave request",
        sendEmail: notifyLeaveWithdrawnForReview,
        details: {
            leaveType: leave.type,
            fromDate: leave.fromDate,
            toDate: leave.toDate,
            days: leave.totalDays,
            reason: leave.reason,
        },
    });

module.exports = {
    getEmployeeReviewContext,
    getLeaveBalanceSnapshot,
    sendRequestEmailToReviewers,
    notifyLeaveReviewers,
    notifyLeaveUpdatedReviewers,
    notifyLeaveWithdrawnReviewers,
};
