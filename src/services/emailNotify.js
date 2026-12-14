const { sendMail } = require("./emailClient");

const MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];

const fmtDate = (d) =>
    new Date(d || Date.now()).toLocaleDateString("en-IN", {
        day: "2-digit", month: "short", year: "numeric",
        timeZone: "Asia/Kolkata"
    });


// ─── Display formatters ───────────────────────────────────────
const toTitleCase = (s = "") =>
    String(s || "")
        .trim()
        .replace(/\s+/g, " ")
        .split(" ")
        .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
        .join(" ");

// "family function" → "Family function"
const capFirst = (s = "") => {
    const t = String(s || "").trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
};

// "casual" → "Casual Leave", "shortLeave" → "Short Leave", "sick_leave" → "Sick Leave"
const formatLeaveType = (t = "") => {
    const spaced = String(t || "")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .trim();
    if (!spaced) return "—";
    const title = toTitleCase(spaced);
    return /leave$/i.test(title) ? title : `${title} Leave`;
};

// Reusable HTML wrapper
const template = (content) => `
<div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
    <div style="background: #1a237e; padding: 20px; text-align: center;">
        <h2 style="color: white; margin: 0;">World WebLogic Pvt Ltd</h2>
    </div>
    <div style="padding: 24px;">
        ${content}
    </div>
    <div style="background: #f5f5f5; padding: 12px; text-align: center; font-size: 12px; color: #999;">
        This is an automated message from World WebLogic HRMS. Do not reply.
    </div>
</div>`;

const row = (label, value) => `
<tr>
    <td style="padding: 8px 0; color: #666; width: 140px;">${label}</td>
    <td style="padding: 8px 0; font-weight: bold; color: #222;">${value}</td>
</tr>`;

const table = (rows) => `
<table style="width: 100%; border-collapse: collapse; margin-top: 16px;">
    ${rows}
</table>`;

// ─── WELCOME EMAIL ────────────────────────────────────────────
const notifyWelcome = async (to, { employeeName, employeeId, designation, department, resetUrl }) => {
    const html = template(`
        <!-- Header -->
        <div style="text-align:center;margin-bottom:28px;">
            <div style="width:56px;height:56px;background:#e8eaf6;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:26px;margin-bottom:12px;">👋</div>
            <h2 style="margin:0;font-size:22px;font-weight:700;color:#0f172a;">Welcome to World WebLogic!</h2>
            <p style="margin:6px 0 0;font-size:14px;color:#64748b;">Your account is ready. Here are your login details.</p>
        </div>

        <!-- Greeting -->
        <p style="font-size:15px;color:#334155;line-height:1.7;margin:0 0 20px;">
                       Hi <strong style="color:#0f172a;">${toTitleCase(employeeName)}</strong>, we're excited to have you on board! 🎉
            Below are your credentials to access the HRMS portal.
        </p>

        <!-- Credentials Box -->
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;margin:0 0 24px;">

            <!-- Box Header -->
            <div style="background:#e8eaf6;padding:10px 18px;border-bottom:1px solid #e2e8f0;">
                <p style="margin:0;font-size:11px;font-weight:700;color:#3949ab;text-transform:uppercase;letter-spacing:0.8px;">🔐 Login Credentials</p>
            </div>

            <!-- Employee ID -->
            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">🪪</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Employee ID</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;font-family:monospace;">${employeeId}</p>
                </div>
            </div>

            <!-- Email -->
            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">📧</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Email</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${to}</p>
                </div>
            </div>

            <!-- Secure password setup -->
            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">🔑</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Password setup</p>
                    <p style="margin:2px 0 0;font-size:14px;color:#1a237e;">Use the secure, single-use setup link below.</p>
                </div>
            </div>

            <!-- Designation -->
            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">💼</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Designation</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${toTitleCase(designation) || "—"}</p>
                </div>
            </div>

            <!-- Department -->
            <div style="display:flex;align-items:center;padding:14px 18px;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">🏢</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Department</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${department || "—"}</p>
                </div>
            </div>

        </div>

        <!-- Login Button -->
        <div style="text-align:center;margin:0 0 24px;">
            <a href="${escapeHtml(resetUrl)}"
               style="display:inline-block;background:#1a237e;color:#ffffff;font-size:15px;font-weight:600;padding:13px 36px;border-radius:8px;text-decoration:none;letter-spacing:0.3px;">
                Set your password →
            </a>
        </div>

        <!-- Warning -->
        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:12px 16px;display:flex;align-items:flex-start;gap:10px;">
            <span style="font-size:16px;line-height:1.4;flex-shrink:0;">⚠️</span>
            <p style="margin:0;font-size:13px;color:#991b1b;line-height:1.6;">
                This link expires in one hour and can only be used once.
            </p>
        </div>
    `);

    return await sendMail({
        to,
        subject: `Welcome to World WebLogic, ${toTitleCase(employeeName)}! 🎉`,
        html
    });
};

// ─── PAYROLL GENERATED ────────────────────────────────────────
const notifyPayrollGenerated = async (to, { month, year, generated, totalNet }) => {
    const html = template(`
        <h3 style="color: #1a237e;">💳 Payroll Generated</h3>
        ${table(`
            ${row("Month", `${MONTHS[month - 1]} ${year}`)}
            ${row("Payslips Created", generated)}
            ${row("Total Payable", `₹${(totalNet || 0).toLocaleString("en-IN")}`)}
            ${row("Generated On", fmtDate(new Date()))}
        `)}
    `);
    return await sendMail({ to, subject: `Payroll Generated — ${MONTHS[month - 1]} ${year}`, html });
};

// ─── PAYSLIP ──────────────────────────────────────────────────
const notifyPersonalPayslip = async (to, { employeeName, month, year, netSalary, payslipUrl, pdfPassword }) => {
    const html = template(`
        <h3 style="color: #1a237e;">💵 Salary Credited</h3>
               <p>Hi <strong>${toTitleCase(employeeName)}</strong>, your salary has been processed.</p>
        ${table(`
            ${row("Month", `${MONTHS[month - 1]} ${year}`)}
            ${row("Net Salary", `₹${(netSalary || 0).toLocaleString("en-IN")}`)}
            ${pdfPassword ? row("Payslip PDF password", `<strong>${escapeHtml(pdfPassword)}</strong>`) : ""}
            ${row("Date", fmtDate(new Date()))}
        `)}
        ${pdfPassword ? `<p>Use this unique password when downloading this month's payslip in HRMS. Keep it private.</p>` : ""}
        ${payslipUrl ? `<a href="${payslipUrl}" style="display:inline-block;margin-top:16px;background:#1a237e;color:white;padding:10px 24px;border-radius:6px;text-decoration:none;">View Payslip</a>` : ""}
    `);
    return await sendMail({ to, subject: `Salary Credited — ${MONTHS[month - 1]} ${year}`, html });
};

// ─── LEAVE APPLIED ────────────────────────────────────────────
const notifyLeaveApplied = async (to, { employeeName, leaveType, fromDate, toDate, days, reason }) => {
    const html = template(`
        <h3 style="color: #1a237e;">🗓️ Leave Request Submitted</h3>
        ${table(`
                       ${row("Employee", toTitleCase(employeeName))}
            ${row("Leave Type", formatLeaveType(leaveType))}
            ${row("From", fmtDate(fromDate))}
            ${row("To", fmtDate(toDate))}
            ${row("Days", days)}
            ${row("Reason", escapeHtml(capFirst(reason)) || "—")}
        `)}
    `);
    return await sendMail({ to, subject: `Leave Request — ${toTitleCase(employeeName)}`, html });
};

// ─── LEAVE APPROVED ───────────────────────────────────────────
const notifyLeaveApproved = async (to, { employeeName, leaveType, fromDate, toDate, days, approvedBy }) => {
    const html = template(`
        <h3 style="color: #2e7d32;">✅ Leave Approved</h3>
        ${table(`
                      ${row("Employee", toTitleCase(employeeName))}
            ${row("Leave Type", formatLeaveType(leaveType))}
            ${row("From", fmtDate(fromDate))}
            ${row("To", fmtDate(toDate))}
            ${row("Days", days)}
            ${row("Approved By", toTitleCase(approvedBy) || "HR")}
        `)}
    `);
    return await sendMail({ to, subject: `Leave Approved — ${MONTHS[new Date(fromDate).getMonth()]}`, html });
};

// ─── LEAVE REJECTED ───────────────────────────────────────────
const notifyLeaveRejected = async (to, { employeeName, leaveType, fromDate, toDate, reason, rejectedBy }) => {
    const html = template(`
        <h3 style="color: #c62828;">❌ Leave Rejected</h3>
        ${table(`
                      ${row("Employee", toTitleCase(employeeName))}
            ${row("Leave Type", formatLeaveType(leaveType))}
            ${row("From", fmtDate(fromDate))}
            ${row("To", fmtDate(toDate))}
            ${row("Rejected By", toTitleCase(rejectedBy) || "HR")}
            ${row("Reason", escapeHtml(capFirst(reason)) || "—")}
        `)}
    `);
    return await sendMail({ to, subject: `Leave Rejected — ${toTitleCase(employeeName)}`, html });
};

// ─── ANNOUNCEMENT ─────────────────────────────────────────────
const escapeHtml = (s = "") =>
    String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

const safeValue = (value) => escapeHtml(value == null ? "—" : String(value));

const notifyLeaveRequestForReview = async (to, {
    employeeName,
    employeeId,
    leaveType,
    fromDate,
    toDate,
    days,
    duration,
    halfDaySession,
    reason,
    leaveBalance,
    attachmentName,
    attachmentUrl,
    noticeType = "New Leave Request",
}) => {
    const balanceText = leaveBalance
        ? `${leaveBalance.available} day(s) available (${leaveBalance.used} used of ${leaveBalance.total})`
        : "Not available";
    const html = template(`
        <h3 style="color:#1a237e;">${safeValue(noticeType)}</h3>
        ${table(`
            ${row("Employee", safeValue(employeeName))}
            ${row("Employee ID", safeValue(employeeId))}
            ${row("Leave Type", safeValue(leaveType))}
            ${row("From", safeValue(fmtDate(fromDate)))}
            ${row("To", safeValue(fmtDate(toDate)))}
            ${row("Days", safeValue(days))}
            ${row("Duration", safeValue(duration))}
            ${row("Half-day session", safeValue(halfDaySession || "—"))}
            ${row("Current balance", safeValue(balanceText))}
            ${row("Reason", safeValue(reason))}
            ${row("Attachment", attachmentUrl
                ? `<a href="${safeValue(attachmentUrl)}">${safeValue(attachmentName || "View supporting document")}</a>`
                : safeValue(attachmentName || "None"))}
        `)}
    `);
    return sendMail({
        to,
        subject: `${safeValue(noticeType)} — ${safeValue(employeeName)} (${safeValue(employeeId)})`,
        html,
    });
};

const notifyLeaveWithdrawnForReview = async (to, {
    employeeName,
    employeeId,
    leaveType,
    fromDate,
    toDate,
    days,
    reason,
}) => {
    const html = template(`
        <h3 style="color:#c62828;">Leave Request Withdrawn</h3>
        ${table(`
            ${row("Employee", safeValue(employeeName))}
            ${row("Employee ID", safeValue(employeeId))}
            ${row("Leave Type", safeValue(leaveType))}
            ${row("From", safeValue(fmtDate(fromDate)))}
            ${row("To", safeValue(fmtDate(toDate)))}
            ${row("Days", safeValue(days))}
            ${row("Reason", safeValue(reason))}
            ${row("Status", "Withdrawn while pending")}
        `)}
    `);
    return sendMail({
        to,
        subject: `Leave Request Withdrawn — ${safeValue(employeeName)} (${safeValue(employeeId)})`,
        html,
    });
};

const notifyHelpdeskTicketForReview = async (to, {
    employeeName,
    employeeId,
    ticketId,
    title,
    description,
    category,
    priority,
    attachments = [],
}) => {
    const attachmentNames = attachments.length
        ? attachments.map((name) => safeValue(name)).join(", ")
        : "None";
    const html = template(`
        <h3 style="color:#1a237e;">New Helpdesk Ticket</h3>
        ${table(`
            ${row("Employee", safeValue(employeeName))}
            ${row("Employee ID", safeValue(employeeId))}
            ${row("Ticket ID", safeValue(ticketId))}
            ${row("Title", safeValue(title))}
            ${row("Description", safeValue(description))}
            ${row("Category", safeValue(category))}
            ${row("Priority", safeValue(priority))}
            ${row("Attachments", attachmentNames)}
        `)}
    `);
    return sendMail({
        to,
        subject: `New Helpdesk Ticket — ${safeValue(employeeName)} (${safeValue(employeeId)})`,
        html,
    });
};

const notifyAttendanceCorrectionForReview = async (to, {
    employeeName,
    employeeId,
    correctionId,
    type,
    date,
    requestedPunchIn,
    requestedPunchOut,
    reason,
}) => {
    const html = template(`
        <h3 style="color:#1a237e;">New Attendance Correction Request</h3>
        ${table(`
            ${row("Employee", safeValue(employeeName))}
            ${row("Employee ID", safeValue(employeeId))}
            ${row("Request ID", safeValue(correctionId))}
            ${row("Correction type", safeValue(type))}
            ${row("Attendance date", safeValue(fmtDate(date)))}
            ${row("Requested punch-in", safeValue(requestedPunchIn ? new Date(requestedPunchIn).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "Not requested"))}
            ${row("Requested punch-out", safeValue(requestedPunchOut ? new Date(requestedPunchOut).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "Not requested"))}
            ${row("Reason", safeValue(reason))}
        `)}
    `);
    return sendMail({
        to,
        subject: `Attendance Correction Request — ${safeValue(employeeName)} (${safeValue(employeeId)})`,
        html,
    });
};

const notifyAnnouncement = async (to, { title, body, postedBy }) => {
    const html = template(`
        <h3 style="color: #1a237e;">📢 New Announcement</h3>
               <h4 style="margin: 0 0 8px;">${escapeHtml(capFirst(title))}</h4>
        <p style="color: #444;">${escapeHtml(capFirst(body)).replace(/\n/g, "<br>")}</p>
        ${table(`
            ${row("Posted By", toTitleCase(postedBy) || "HR")}
            ${row("Date", fmtDate(new Date()))}
        `)}
    `);
    return await sendMail({ to, subject: `Announcement: ${capFirst(title)}`, html });
};

// ─── NEW EMPLOYEE ─────────────────────────────────────────────
const notifyNewEmployee = async (to, { name, employeeId, designation, department, joiningDate }) => {
    const html = template(`
        <h3 style="color: #1a237e;">👋 New Team Member!</h3>
        ${table(`
                      ${row("Name", toTitleCase(name))}
            ${row("Employee ID", String(employeeId || "").toUpperCase())}
            ${row("Designation", toTitleCase(designation) || "—")}
            ${row("Department", department || "—")}
            ${row("Joining Date", fmtDate(joiningDate))}
        `)}
    `);
    return await sendMail({ to, subject: `New Employee Joined — ${toTitleCase(name)}`, html });
};

// ─── HOLIDAY ──────────────────────────────────────────────────
const notifyHoliday = async (to, { name, date, markedBy }) => {
    const html = template(`
        <h3 style="color: #1a237e;">📅 Holiday Announced</h3>
        ${table(`
                      ${row("Holiday", toTitleCase(name))}
            ${row("Date", fmtDate(date))}
            ${row("Added By", toTitleCase(markedBy) || "HR")}
        `)}
    `);
    return await sendMail({ to, subject: `Holiday: ${toTitleCase(name)} — ${fmtDate(date)}`, html });
};


// ─── SHIFT CHANGED ────────────────────────────────────────────
const notifyShiftChanged = async (to, { employeeName, shiftLabel, startTime, endTime, graceMinutes, halfDayAfterMinutes, changedBy }) => {
    const html = template(`
        <!-- Header -->
        <div style="text-align:center;margin-bottom:28px;">
            <div style="width:56px;height:56px;background:#e8eaf6;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:26px;margin-bottom:12px;">🕐</div>
            <h2 style="margin:0;font-size:22px;font-weight:700;color:#0f172a;">Shift Timing Updated</h2>
            <p style="margin:6px 0 0;font-size:14px;color:#64748b;">Your shift schedule has been changed by HR.</p>
        </div>

        <p style="font-size:15px;color:#334155;line-height:1.7;margin:0 0 20px;">
                    Hi <strong style="color:#0f172a;">${toTitleCase(employeeName)}</strong>, your shift timing has been updated. Please find the new details below.
        </p>

        <!-- Shift Details Box -->
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;margin:0 0 24px;">
            <div style="background:#e8eaf6;padding:10px 18px;border-bottom:1px solid #e2e8f0;">
                <p style="margin:0;font-size:11px;font-weight:700;color:#3949ab;text-transform:uppercase;letter-spacing:0.8px;">📋 New Shift Details</p>
            </div>

            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">🏷️</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Shift Name</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${toTitleCase(shiftLabel) || "Custom Shift"}</p>
                </div>
            </div>

            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">🌅</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Shift Start</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${startTime}</p>
                </div>
            </div>

            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">🌆</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Shift End</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${endTime}</p>
                </div>
            </div>

            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">⏱️</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Late Grace Window</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${graceMinutes} minutes after shift start</p>
                </div>
            </div>

            <div style="display:flex;align-items:center;padding:14px 18px;border-bottom:1px solid #f1f5f9;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">📊</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Half-Day Threshold</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${halfDayAfterMinutes} minutes after shift start</p>
                </div>
            </div>

            <div style="display:flex;align-items:center;padding:14px 18px;">
                <div style="width:36px;height:36px;background:#e8eaf6;border-radius:8px;display:inline-block;text-align:center;line-height:36px;font-size:16px;flex-shrink:0;">👤</div>
                <div style="margin-left:14px;">
                    <p style="margin:0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.5px;">Updated By</p>
                    <p style="margin:2px 0 0;font-size:14px;font-weight:600;color:#0f172a;">${toTitleCase(changedBy) || "HR"}</p>
                </div>
            </div>
        </div>

        <!-- Login Button -->
        <div style="text-align:center;margin:0 0 24px;">
            <a href="https://wwlhrms.digitalwebguider.com"
               style="display:inline-block;background:#1a237e;color:#ffffff;font-size:15px;font-weight:600;padding:13px 36px;border-radius:8px;text-decoration:none;letter-spacing:0.3px;">
                View in HRMS →
            </a>
        </div>

        <!-- Note -->
        <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:12px 16px;display:flex;align-items:flex-start;gap:10px;">
            <span style="font-size:16px;line-height:1.4;flex-shrink:0;">ℹ️</span>
            <p style="margin:0;font-size:13px;color:#0c4a6e;line-height:1.6;">
                This change is effective immediately. Please ensure you adjust your schedule accordingly.
                Contact HR if you have any questions.
            </p>
        </div>
    `);

    return await sendMail({
        to,
        subject: `Your Shift Timing Has Been Updated — ${toTitleCase(shiftLabel) || "New Shift"}`,
        html,
    });
};


// ─── PASSWORD CHANGED ─────────────────────────────────────────
const notifyPasswordChanged = async (to, { employeeName, employeeId, email }) => {
    const html = template(`
        <h3 style="color: #1a237e;">🔑 Password Changed</h3>
        <p>Hi <strong>${toTitleCase(employeeName)}</strong>, your HRMS password was changed successfully.</p>
        ${table(`
            ${row("Employee ID", String(employeeId || "").toUpperCase())}
            ${row("Username (Email)", escapeHtml(email))}
            ${row("Changed On", new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }))}
        `)}
        <div style="text-align:center;margin:24px 0;">
            <a href="https://wwlhrms.digitalwebguider.com"
               style="display:inline-block;background:#1a237e;color:#ffffff;font-size:15px;font-weight:600;padding:13px 36px;border-radius:8px;text-decoration:none;">
                Login to HRMS →
            </a>
        </div>
        <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:12px 16px;">
            <p style="margin:0;font-size:13px;color:#991b1b;line-height:1.6;">
                If you did not make this change, contact HR immediately.
                Do not share your credentials with anyone.
            </p>
        </div>
    `);
    return await sendMail({ to, subject: "Your HRMS Password Was Changed", html });
};

const notifyPasswordReset = async (to, { resetUrl }) => {
    const html = template(`
        <h3 style="color:#1a237e;">Set or reset your HRMS password</h3>
        <p>Use the single-use link below. It expires in one hour.</p>
        <p><a href="${escapeHtml(resetUrl)}">Continue to secure password setup</a></p>
        <p>If you did not request this, ignore this email.</p>
    `);
    return sendMail({ to, subject: "HRMS password setup link", html });
};

const notifyAccountPasswordChangeOtp = async (to, { employeeName, employeeId, otp }) => {
    const html = template(`
        <h3 style="color:#1a237e;">Verify your password change</h3>
        <p>Hi <strong>${escapeHtml(toTitleCase(employeeName))}</strong>, use this code to confirm your HRMS password change.</p>
        ${table(`${row("Employee ID", escapeHtml(String(employeeId || "").toUpperCase()))}${row("Verification code", `<span style="font-size:24px;letter-spacing:5px;">${escapeHtml(otp)}</span>`)}`)}
        <p>This code expires in 10 minutes and can only be used once. If you did not request this change, ignore this email and contact HR.</p>
    `);
    return sendMail({ to, subject: "Verify your HRMS password change", html });
};

module.exports = {
    notifyWelcome,
    notifyPayrollGenerated,
    notifyPersonalPayslip,
    notifyLeaveApplied,
    notifyLeaveRequestForReview,
    notifyLeaveWithdrawnForReview,
    notifyHelpdeskTicketForReview,
    notifyAttendanceCorrectionForReview,
    notifyLeaveApproved,
    notifyLeaveRejected,
    notifyAnnouncement,
    notifyNewEmployee,
    notifyHoliday,
    notifyShiftChanged,
    notifyPasswordChanged,
    notifyPasswordReset,
    notifyAccountPasswordChangeOtp,
};
