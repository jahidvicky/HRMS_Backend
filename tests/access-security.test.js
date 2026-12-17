const test = require("node:test");
const assert = require("node:assert/strict");
process.env.OFFICE_NETWORK_CIDRS = "203.0.113.0/24,2001:db8::/32";
const { isOfficeAddress, findApprovedDevice, isWithinOfficeGeofence } = require("../src/utils/attendanceAccess");
const { canManageRole } = require("../src/utils/accountAccess");
const { getMissingPunchAction } = require("../src/utils/attendanceMissingPunch");
const Attendance = require("../src/models/attendance.model");
const mongoose = require("mongoose");

test("office access checks server IP ranges and handles IPv4 mapped addresses", () => {
    assert.equal(isOfficeAddress("::ffff:203.0.113.4"), true);
    assert.equal(isOfficeAddress("2001:db8::5"), true);
    assert.equal(isOfficeAddress("198.51.100.1"), false);
    assert.equal(isOfficeAddress("invalid"), false);
});

test("device identity alone cannot replace the approved token", () => {
    const devices = [{ deviceToken: "secret", deviceUUID: "known" }];
    assert.equal(findApprovedDevice(devices, "known"), null);
    assert.equal(findApprovedDevice(devices, ""), null);
    assert.equal(findApprovedDevice(devices, "secret"), devices[0]);
});

test("mobile attendance GPS access requires accurate coordinates inside the office geofence", () => {
    assert.equal(isWithinOfficeGeofence({ lat: 28.615965, lng: 77.379184, accuracy: 20 }), true);
    assert.equal(isWithinOfficeGeofence({ lat: 28.615965, lng: 77.379184, accuracy: 101 }), false);
    assert.equal(isWithinOfficeGeofence({ lat: 28.615965, lng: 77.379184, accuracy: 0 }), false);
    assert.equal(isWithinOfficeGeofence({ lat: 28.7, lng: 77.5, accuracy: 10 }), false);
    assert.equal(isWithinOfficeGeofence({ lat: 91, lng: 77.379184, accuracy: 10 }), false);
});

test("attendance model accepts GPS-verified mobile punches", async () => {
    const attendance = new Attendance({
        user: new mongoose.Types.ObjectId(),
        date: new Date(),
        dateString: "2026-12-17",
        verifiedBy: "gps",
    });
    await assert.doesNotReject(() => attendance.validate());
});

test("HR missing-punch actions expose only fields that are actually missing", () => {
    assert.equal(getMissingPunchAction(null), "punch_in");
    assert.equal(getMissingPunchAction({ punchIn: new Date(), punchOut: null }), "punch_out");
    assert.equal(getMissingPunchAction({ punchIn: new Date(), punchOut: new Date() }), null);
});

test("management cannot change higher privilege accounts", () => {
    assert.equal(canManageRole("hr", "employee"), true);
    assert.equal(canManageRole("hr", "hr"), false);
    assert.equal(canManageRole("manager", "superadmin"), false);
    assert.equal(canManageRole("tl", "employee"), false);
    assert.equal(canManageRole("superadmin", "manager"), true);
});
