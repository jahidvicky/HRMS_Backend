const express = require("express");
const { servePrivateFile } = require("../utils/privateFiles");
const router = express.Router();

router.get("/:bucket/:filename", servePrivateFile);

module.exports = router;
