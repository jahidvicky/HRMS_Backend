const net = require("node:net");

// Only server-observed addresses in explicitly configured networks are trusted.
// The reverse proxy must be configured consistently with Express trust proxy.
const officeNetworks = new net.BlockList();
// Keep this point aligned with the office location used by the attendance UI.
const OFFICE_LOCATION = { lat: 28.615965009689685, lng: 77.37918363418639 };
const OFFICE_GEOFENCE_RADIUS_METERS = 150;
const MAX_GPS_ACCURACY_METERS = 100;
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

const isWithinOfficeGeofence = ({ lat, lng, accuracy } = {}) => {
    const latitude = Number(lat);
    const longitude = Number(lng);
    const reportedAccuracy = Number(accuracy);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
        !Number.isFinite(reportedAccuracy) || reportedAccuracy <= 0 || reportedAccuracy > MAX_GPS_ACCURACY_METERS) {
        return false;
    }

    const toRadians = degrees => degrees * Math.PI / 180;
    const deltaLat = toRadians(latitude - OFFICE_LOCATION.lat);
    const deltaLng = toRadians(longitude - OFFICE_LOCATION.lng);
    const a = Math.sin(deltaLat / 2) ** 2 +
        Math.cos(toRadians(OFFICE_LOCATION.lat)) * Math.cos(toRadians(latitude)) * Math.sin(deltaLng / 2) ** 2;
    const distance = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return distance + reportedAccuracy <= OFFICE_GEOFENCE_RADIUS_METERS;
};

const verifyAttendanceAccess = async (userId, token, ip, offline = false, { location, allowMobileLocation = false } = {}) => {
    const User = require("../models/user.model");
    const user = await User.findById(userId).select("approvedDevices").lean();
    const device = findApprovedDevice(user?.approvedDevices, token);
    if (device) return { device, verifiedBy: offline ? "offline" : "device" };
    if (!offline && isOfficeAddress(ip)) return { device: null, verifiedBy: "ip" };
    if (!offline && allowMobileLocation && isWithinOfficeGeofence(location)) return { device: null, verifiedBy: "gps" };
    return null;
};

module.exports = { isOfficeAddress, findApprovedDevice, isWithinOfficeGeofence, verifyAttendanceAccess };
