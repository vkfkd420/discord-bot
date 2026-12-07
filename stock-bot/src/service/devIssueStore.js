const MAX_ENTRIES = 50;
const digests = new Map();

function saveDigest(messageId, issues, updatedAt = Date.now()) {
    digests.set(messageId, { issues, updatedAt });
    while (digests.size > MAX_ENTRIES) {
        digests.delete(digests.keys().next().value);
    }
}

function getDigest(messageId) {
    return digests.get(messageId);
}

module.exports = { saveDigest, getDigest };
