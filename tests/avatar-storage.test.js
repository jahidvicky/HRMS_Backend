const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { normalizeImage } = require("../src/services/avatarStorage");

test("profile images are normalized to bounded WebP images", async () => {
    const input = await sharp({ create: {
        width: 900, height: 600, channels: 3, background: "#6555cc",
    } }).png().toBuffer();
    const output = await normalizeImage(input);
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.format, "webp");
    assert.ok(metadata.width <= 512 && metadata.height <= 512);
});

test("invalid profile images are rejected", async () => {
    await assert.rejects(normalizeImage(Buffer.from("not an image")));
});
