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

        if (!decoded.id || !decoded.sessionId) {
            return res.status(401).json({
                success: false,
                message:
                    "Invalid session. Please sign in again.",
            });
        }

        const user = await User.findById(decoded.id);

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

        const validSession = user.sessions?.some(
            (session) =>
                session.sessionId === decoded.sessionId
        );

        if (!validSession) {
            return res.status(401).json({
                success: false,
                message:
                    "Session has been revoked. Please sign in again.",
            });
        }

        req.user = user;

        // Preserve compatibility with existing controllers
        req.user.sessionId = decoded.sessionId;

        req.sessionId = decoded.sessionId;

        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Token invalid or expired",
        });
    }
};

module.exports = protect;
