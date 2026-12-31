const { readFileSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");

const host = "https://chromewebstore.googleapis.com";
const item = "/v2/publishers/fa8cee1c-c0f1-42cb-b176-c2f9561ab70f/items/hnekeinjlfdokbmlkpkbdicdpkddpfff";

async function submit(token, tag, zip) {
    if (!token || !/^v\d+\.\d+\.\d+$/.test(tag)) {
        throw new Error("A store token and vX.Y.Z tag are required");
    }
    const version = tag.slice(1);
    async function request(path, body, contentType) {
        const headers = { Authorization: `Bearer ${token}` };
        if (body) headers["Content-Type"] = contentType;
        const response = await fetch(host + path, {
            method: body ? "POST" : "GET",
            headers,
            body,
            redirect: "error",
            signal: AbortSignal.timeout(60_000)
        });
        if (!response.ok) throw new Error(`Chrome Web Store HTTP ${response.status}: ${await response.text()}`);
        return response.json();
    }

    const status = () => request(item + ":fetchStatus");
    const current = await status();
    const submitted = current.submittedItemRevisionStatus?.state;
    if (submitted && !["REJECTED", "CANCELLED"].includes(submitted)) {
        throw new Error(`Existing submission is ${submitted}`);
    }
    if (current.lastAsyncUploadState === "IN_PROGRESS") throw new Error("An upload is already in progress");
    const channels = current.publishedItemRevisionStatus.distributionChannels;
    if (!channels.length || channels.some(({ crxVersion }) =>
        !crxVersion || version.localeCompare(crxVersion, "en", { numeric: true }) <= 0
    )) {
        throw new Error(`Version ${version} must exceed every published version`);
    }

    const upload = await request("/upload" + item + ":upload", zip, "application/zip");
    let state = upload.uploadState;
    for (let i = 0; state === "IN_PROGRESS" && i < 24; i++) {
        await delay(5000);
        state = (await status()).lastAsyncUploadState;
    }
    if (state !== "SUCCEEDED") throw new Error(`Upload did not succeed: ${state}`);
    if (upload.uploadState === "SUCCEEDED" && upload.crxVersion !== version) {
        throw new Error(`Unexpected uploaded version: ${upload.crxVersion}`);
    }

    const result = await request(item + ":publish", JSON.stringify({
        publishType: "DEFAULT_PUBLISH",
        blockOnWarnings: true
    }), "application/json");
    if (!["PENDING_REVIEW", "PUBLISHED"].includes(result.state)) {
        throw new Error(`Unexpected publish state: ${result.state}`);
    }
    console.log(`Chrome Web Store ${version}: ${result.state}`);
}

if (require.main === module) {
    submit(process.env.STORE_TOKEN, process.env.GITHUB_REF_NAME, readFileSync("auto-tab-timer.zip"))
        .catch(error => {
            console.error(error.message);
            process.exitCode = 1;
        });
}

module.exports = { submit };
