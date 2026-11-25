import assert from "node:assert/strict";
import test from "node:test";
import { defaultRememberChoice, SessionStorage } from "../src/session/storage";
import { handleSessionChoice } from "../src/telegram/session";
import { CleaningEvent } from "../src/cleaning/event";

function storage()
{
    const values = new Map<string, string>();
    const session = new SessionStorage({
        get: async (key) => values.get(key) ?? null,
        put: async (key, value) => { values.set(key, value); },
        remove: async (key) => { values.delete(key); },
    });
    return { session, values };
}

test("remember starts unchecked and saves only the explicit choice", async () =>
{
    const { session } = storage();
    assert.equal(defaultRememberChoice, false);
    assert.equal(await session.preference(), "ask");
    await session.remember("revoke", defaultRememberChoice);
    assert.equal(await session.preference(), "ask");
    await session.remember("keep", true);
    assert.equal(await session.preference(), "keep");
    await session.remember("revoke", true);
    await session.forgetSession();
    assert.equal(await session.preference(), "revoke");
    await session.resetPreference();
    assert.equal(await session.preference(), "ask");
});

test("secure storage errors propagate and no plaintext fallback is attempted", async () =>
{
    const writes: string[] = [];
    const session = new SessionStorage({
        get: async () => { throw new Error("Keystore unavailable"); },
        put: async (key) =>
        {
            writes.push(key);
            if (key === "teleclean.authorization") throw new Error("Keystore unavailable");
        },
        remove: async () => {},
    });
    await assert.rejects(session.saveSession("sample"), /Keystore unavailable/);
    await assert.rejects(session.readSession(), /Keystore unavailable/);
    assert.deepEqual(writes, ["teleclean.retained", "teleclean.authorization"]);
    await assert.rejects(session.saveSession("x".repeat(2049)), /cannot be stored securely/);
});

test("keep and revoke are distinct and a failed revoke cannot save the remembered choice", async () =>
{
    const actions: string[] = [];
    const handlers = {
        keep: async () => { actions.push("keep"); },
        revoke: async () => { actions.push("revoke"); },
        remember: async () => { actions.push("remember"); },
    };
    await handleSessionChoice("keep", handlers);
    await handleSessionChoice("revoke", handlers);
    assert.deepEqual(actions, ["keep", "remember", "revoke", "remember"]);
    await assert.rejects(handleSessionChoice("revoke", {
        ...handlers,
        revoke: async () => { throw new Error("Telegram did not confirm revocation"); },
    }), /did not confirm revocation/);
    assert.deepEqual(actions, ["keep", "remember", "revoke", "remember"]);
});

test("remembering a session choice leaves cleaning confirmation mandatory", async () =>
{
    const { session } = storage();
    for (const choice of ["keep", "revoke"] as const)
    {
        await session.remember(choice, true);
        const event = new CleaningEvent("123", [{ key: "user:456", title: "Example", kind: "user", usernames: [] }]);
        assert.equal(await event.run({
            accountId: async () => assert.fail("No confirmation"),
            clean: async () => assert.fail("No confirmation"),
        }, () => true, async () => {}, () => {}), undefined);
    }
});
