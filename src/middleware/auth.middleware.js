const jwt = require("jsonwebtoken");
const User = require("../models/user.model");

const protect = async (req, res, next) => {
    try {
        let token;

        if (req.headers.authorization?.startsWith("Bearer")) {
            token = req.headers.authorization.split(" ")[1];
        }

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Not authorized",
            });
        }

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET,
            {
                algorithms: ["HS256"],
            }
        );

        if (!decoded.id) {
            return res.status(401).json({
                success: false,
                message: "Invalid token. Please sign in again.",
            });
        }

        const user = await User.findById(decoded.id).select("+tokenVersion +passwordChangedAt");

        if (
            !user ||
            user.status !== "active" ||
            user.isDeleted
        ) {
            return res.status(401).json({
                success: false,
                message: "Account is unavailable.",
            });
        }

        if (decoded.tokenVersion !== undefined && decoded.tokenVersion !== user.tokenVersion) {
            return res.status(401).json({
                success: false,
                message: "Credentials changed. Please sign in again.",
            });
        }

        if (user.passwordChangedAt && decoded.iat * 1000 < user.passwordChangedAt.getTime()) {
            return res.status(401).json({
                success: false,
                message: "Credentials changed. Please sign in again.",
            });
        }

        req.user = user;

        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Token invalid or expired",
        });
    }
};

module.exports = protect;
