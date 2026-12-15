const net = require("node:net");

// Only server-observed addresses in explicitly configured networks are trusted.
// The reverse proxy must be configured consistently with Express trust proxy.
const officeNetworks = new net.BlockList();
for (const entry of (process.env.OFFICE_NETWORK_CIDRS || "").split(",").map(s => s.trim()).filter(Boolean)) {
    const [address, prefix, ...extra] = entry.split("/");
    const version = net.isIP(address);
    const bits = version === 4 ? 32 : 128;
    if (!version || extra.length || (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > bits))) {
        throw new Error("Invalid OFFICE_NETWORK_CIDRS entry");
    }
    const type = version === 4 ? "ipv4" : "ipv6";
    if (prefix === undefined) officeNetworks.addAddress(address, type);
    else officeNetworks.addSubnet(address, Number(prefix), type);
}

const isOfficeAddress = (ip) => {
    const address = String(ip || "").replace(/^::ffff:/i, "");
    const version = net.isIP(address);
    return Boolean(version && officeNetworks.check(address, version === 4 ? "ipv4" : "ipv6"));
};

const findApprovedDevice = (devices, token) =>
    typeof token === "string" && token.length > 0
        ? devices?.find(device => device.deviceToken === token) || null
        : null;

const verifyAttendanceAccess = async (userId, token, ip, offline = false) => {
    const User = require("../models/user.model");
    const user = await User.findById(userId).select("approvedDevices").lean();
    const device = findApprovedDevice(user?.approvedDevices, token);
    if (device) return { device, verifiedBy: offline ? "offline" : "device" };
    if (!offline && isOfficeAddress(ip)) return { device: null, verifiedBy: "ip" };
    return null;
};

module.exports = { isOfficeAddress, findApprovedDevice, verifyAttendanceAccess };
