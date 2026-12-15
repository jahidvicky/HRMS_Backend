const express = require("express");
const router = express.Router();
const protect = require("../middleware/auth.middleware");
const allowRoles = require("../middleware/role.middleware");
const {
    getAllTemplates,
    getTemplate,
    createTemplate,
    updateTemplate,
    deleteTemplate,
} = require("../controllers/celebrationTemplate.controller");

router.use(protect);
router.get("/", getAllTemplates);
router.get("/:id", getTemplate);
router.post("/create", allowRoles("hr", "manager", "superadmin"), createTemplate);
router.put("/update/:id", allowRoles("hr", "manager", "superadmin"), updateTemplate);
router.delete("/delete/:id", allowRoles("hr", "manager", "superadmin"), deleteTemplate);

module.exports = router;
