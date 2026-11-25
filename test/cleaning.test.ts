import assert from "node:assert/strict";
import test from "node:test";
import { CleaningEvent, emptyCounts, findChats, interruptedSummary, type Chat, type CleaningAdapter, type Recovery } from "../src/cleaning/event";

function chat(key: string, details: Partial<Chat> = {}): Chat
{
    return { key, title: "Ｓｔｕｄｙ Circle", usernames: ["campusHelp"], kind: "basic-group", ownership: "not-owned", ...details };
}

const checkpoint = async () => {};
const noProgress = () => {};
const noPace = async () => {};
const active = () => true;

test("normalizes literal queries and excludes owned/unknown chats even for all", () =>
{
    const admin = chat("basic-group:9007199254740995");
    const person = chat("user:9007199254740995", { kind: "user", ownership: undefined });
    const ineligible = [
        chat("basic-group:1", { ownership: "owned" }),
        chat("supergroup:1", { kind: "supergroup", ownership: "owned" }),
        chat("broadcast:1", { kind: "broadcast", ownership: "owned" }),
        chat("broadcast:2", { kind: "broadcast", ownership: "unknown" }),
    ];
    const records = [admin, person, ...ineligible, admin];
    assert.deepEqual(findChats(records, "  study  ", "all"), [admin, person]);
    assert.deepEqual(findChats(records, "campusHELP", "groups"), [admin]);
    assert.deepEqual(findChats(records, "study", "channels"), []);
    assert.deepEqual(findChats(records, ".*", "all"), []);
    assert.throws(() => findChats(records, " ", "all"));
});

test("removing a match and cancelling confirmation send no requests", async () =>
{
    const event = new CleaningEvent("1", [chat("a"), chat("b")]);
    let requests = 0;
    const adapter: CleaningAdapter = {
        accountId: async () => { requests++; return "1"; },
        clean: async () => { requests++; return { status: "successful" }; },
    };
    event.toggle("a");
    assert.deepEqual(event.confirm()?.map((item) => item.key), ["b"]);
    event.cancelConfirmation();
    assert.equal(await event.run(adapter, active, checkpoint, noProgress), undefined);
    assert.equal(requests, 0);
});

test("runs exactly the immutable approved IDs, sequentially and only once", async () =>
{
    const event = new CleaningEvent("1", [chat("a"), chat("b"), chat("c")]);
    event.toggle("b");
    const approved = event.confirm();
    assert.ok(Object.isFrozen(approved));
    assert.ok(Object.isFrozen(approved?.[0]));
    event.toggle("b");
    const order: string[] = [];
    const adapter: CleaningAdapter = {
        accountId: async () => "1",
        clean: async ({ key }) =>
        {
            order.push(`start ${key}`);
            await Promise.resolve();
            order.push(`finish ${key}`);
            return { status: "successful" };
        },
    };
    const first = event.run(adapter, active, checkpoint, noProgress, noPace);
    assert.equal(await event.run(adapter, active, checkpoint, noProgress), undefined);
    assert.equal((await first)?.counts.successful, 2);
    assert.deepEqual(order, ["start a", "finish a", "start c", "finish c"]);
});

test("account changes prevent all approved actions", async () =>
{
    const event = new CleaningEvent("1", [chat("a")]);
    event.confirm();
    const summary = await event.run({
        accountId: async () => "2",
        clean: async () => assert.fail("Must revalidate the account"),
    }, active, checkpoint, noProgress);
    assert.equal(summary?.state, "failed");
    assert.equal(summary?.counts["not attempted"], 1);
});

test("a revoked account authorization stops the event before any cleaning request", async () =>
{
    const event = new CleaningEvent("1", [chat("a")]);
    event.confirm();
    const summary = await event.run({
        accountId: async () => null,
        clean: async () => assert.fail("No valid authorization"),
    }, active, checkpoint, noProgress);
    assert.equal(summary?.expired, true);
    assert.equal(summary?.counts["not attempted"], 1);
});

test("stop and backgrounding prevent further requests after the current operation", async () =>
{
    for (const stopExplicitly of [true, false])
    {
        const event = new CleaningEvent("1", [chat("a"), chat("b")]);
        let visible = true;
        event.confirm();
        const calls: string[] = [];
        const summary = await event.run({
            accountId: async () => "1",
            clean: async ({ key }, mayContinue) =>
            {
                assert.ok(mayContinue());
                calls.push(key);
                if (stopExplicitly) event.stop();
                else visible = false;
                assert.equal(mayContinue(), false);
                return { status: "successful" };
            },
        }, () => visible, checkpoint, noProgress, noPace);
        assert.equal(summary?.state, "stopped");
        assert.deepEqual(calls, ["a"]);
        assert.equal(summary?.counts["not attempted"], 1);
    }
});

test("rate limits pause and transport uncertainty is recorded without a retry", async () =>
{
    for (const rateLimited of [true, false])
    {
        const event = new CleaningEvent("1", [chat("a"), chat("b")]);
        event.confirm();
        let calls = 0;
        const summary = await event.run({
            accountId: async () => "1",
            clean: async () =>
            {
                calls++;
                if (rateLimited) return { status: "failed", stop: "rate-limit" };
                throw new Error("Network closed");
            },
        }, active, checkpoint, noProgress, noPace);
        assert.equal(calls, 1);
        assert.equal(summary?.state, rateLimited ? "paused" : "failed");
        assert.equal(summary?.counts[rateLimited ? "failed" : "uncertain"], 1);
        assert.equal(summary?.counts["not attempted"], 1);
    }
});

test("recovery reports an interrupted in-flight request and has no executable snapshot", () =>
{
    const pending: Recovery = { accountId: "1", state: "running", counts: emptyCounts(2), inFlight: true };
    const summary = interruptedSummary(pending);
    assert.equal(summary.state, "interrupted");
    assert.equal(summary.counts.uncertain, 1);
    assert.equal(summary.counts["not attempted"], 1);
    assert.deepEqual(summary.results, []);
});
