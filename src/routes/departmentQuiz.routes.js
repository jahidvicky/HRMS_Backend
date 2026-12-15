const express = require("express");
const router = express.Router();
const protect = require("../middleware/auth.middleware");
const allowRoles = require("../middleware/role.middleware");
const { getTodayQuiz, postAnswer, postHint, revealAnswer, getProgress } = require("../controllers/departmentQuiz.controller");

router.use(protect, allowRoles("employee", "tl"));
router.get("/today", getTodayQuiz);
router.post("/answer", postAnswer);
router.post("/hint", postHint);
router.post("/reveal-answer", revealAnswer);
router.get("/progress", getProgress);

module.exports = router;
