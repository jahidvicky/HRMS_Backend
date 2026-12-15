const test = require("node:test");
const assert = require("node:assert/strict");
process.env.OFFICE_NETWORK_CIDRS = "203.0.113.0/24,2001:db8::/32";
const { isOfficeAddress, findApprovedDevice } = require("../src/utils/attendanceAccess");
const { canManageRole } = require("../src/utils/accountAccess");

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

test("management cannot change higher privilege accounts", () => {
    assert.equal(canManageRole("hr", "employee"), true);
    assert.equal(canManageRole("hr", "hr"), false);
    assert.equal(canManageRole("manager", "superadmin"), false);
    assert.equal(canManageRole("tl", "employee"), false);
    assert.equal(canManageRole("superadmin", "manager"), true);
});
