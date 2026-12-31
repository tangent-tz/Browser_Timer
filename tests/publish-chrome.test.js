/** @jest-environment node */
jest.mock("node:timers/promises", () => ({ setTimeout: jest.fn() }));
const { submit } = require("../scripts/publish-chrome");

const zip = Buffer.from("test zip");
const published = {
    publishedItemRevisionStatus: { distributionChannels: [{ crxVersion: "1.3.0" }] }
};
const run = (tag = "v1.4.0") => submit("test-token", tag, zip);

function reply(data, status = 200) {
    fetch.mockResolvedValueOnce(Response.json(data, { status }));
}

beforeEach(() => {
    jest.spyOn(global, "fetch").mockImplementation(() => {
        throw new Error("Unexpected network request");
    });
});
afterEach(() => jest.restoreAllMocks());

test("submits the exact ZIP for review and blocks validation warnings", async () => {
    reply(published);
    reply({ uploadState: "SUCCEEDED", crxVersion: "1.10.0" });
    reply({ state: "PENDING_REVIEW" });
    await run("v1.10.0");
    const [status, upload, publish] = fetch.mock.calls;
    expect(status[1].method).toBe("GET");
    expect(upload[0]).toMatch(/\/upload\/v2\/.+:upload$/);
    expect(upload[1].method).toBe("POST");
    expect(upload[1].body).toBe(zip);
    expect(publish[0]).toMatch(/:publish$/);
    expect(JSON.parse(publish[1].body)).toEqual({ publishType: "DEFAULT_PUBLISH", blockOnWarnings: true });
});

test("waits for asynchronous upload completion before publishing", async () => {
    reply(published);
    reply({ uploadState: "IN_PROGRESS" });
    reply({ lastAsyncUploadState: "SUCCEEDED" });
    reply({ state: "PUBLISHED" });
    await run();
    expect(fetch.mock.calls[2][0]).toMatch(/:fetchStatus$/);
    expect(fetch.mock.calls[3][0]).toMatch(/:publish$/);
});

test.each(["v1.2.9", "v1.3.0"])("rejects a non-increasing version %s", async tag => {
    reply(published);
    await expect(run(tag)).rejects.toThrow("must exceed");
    expect(fetch).toHaveBeenCalledTimes(1);
});

test.each(["PENDING_REVIEW", "STAGED"])("leaves an existing %s submission alone", async state => {
    reply({ ...published, submittedItemRevisionStatus: { state } });
    await expect(run()).rejects.toThrow(state);
    expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([
    [{ uploadState: "FAILED" }, 200, "Upload did not succeed"],
    [{ uploadState: "SUCCEEDED", crxVersion: "1.3.0" }, 200, "Unexpected uploaded version"],
    [{ error: "invalid package" }, 400, "HTTP 400"]
])("stops before publishing on upload error %j", async (data, status, error) => {
    reply(published);
    reply(data, status);
    await expect(run()).rejects.toThrow(error);
    expect(fetch).toHaveBeenCalledTimes(2);
});

test("rejects an invalid tag before contacting the store", async () => {
    await expect(run("v1.4.0-beta")).rejects.toThrow("tag");
    expect(fetch).not.toHaveBeenCalled();
});
