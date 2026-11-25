import assert from "node:assert/strict";
import test from "node:test";
import { Api, helpers, type TelegramClient } from "teleproto";
import { classifyChat, TelegramChats, unauthorized } from "../src/telegram/chats";
import { revokeAuthorization, signIn, telegramSignInError } from "../src/telegram/session";

const id = helpers.returnBigInt("9007199254740997");
const hash = helpers.returnBigInt("31");
const shared = { id, title: "Study", photo: new Api.ChatPhotoEmpty(), date: 0 };
const person = new Api.User({ id, accessHash: hash, firstName: "Study", min: false });
const adminRights = new Api.ChatAdminRights({ changeInfo: true });

function basic(creator?: boolean)
{
    return new Api.Chat({ ...shared, participantsCount: 2, version: 1, creator, adminRights });
}

function channel(overrides: Partial<ConstructorParameters<typeof Api.Channel>[0]> = {})
{
    return new Api.Channel({ ...shared, accessHash: hash, min: false, broadcast: true, creator: false, ...overrides });
}

function fakeTelegram(entity: Api.Chat | Api.Channel | Api.User, current: typeof entity)
{
    const requests: Api.AnyRequest[] = [];
    let continuation = false;
    const invoke: TelegramClient["invoke"] = async (request, _dc, options) =>
    {
        assert.equal(options?.maxRetryCount, 0);
        requests.push(request);
        if (request instanceof Api.messages.GetChats || request instanceof Api.channels.GetChannels)
        {
            assert.ok(current instanceof Api.Chat || current instanceof Api.Channel);
            return new Api.messages.Chats({ chats: [current] });
        }
        if (request instanceof Api.users.GetUsers) return [current];
        if (request instanceof Api.messages.DeleteChatUser || request instanceof Api.channels.LeaveChannel)
            return new Api.UpdatesTooLong();
        if (request instanceof Api.messages.DeleteHistory)
        {
            const offset = continuation ? 0 : 1;
            continuation = true;
            return new Api.messages.AffectedHistory({ pts: 0, ptsCount: 0, offset });
        }
        throw new Error(`Unexpected request ${request.className}`);
    };
    const adapter = new TelegramChats({
        getMe: async () => person,
        async *iterDialogs()
        {
            yield { entity };
        },
        invoke,
    });
    return { adapter, requests };
}

test("classifies supported peers and excludes self, migrated, inaccessible, and left peers", () =>
{
    assert.equal(classifyChat(person, "1")?.key, "user:9007199254740997");
    assert.equal(classifyChat(person, id.toString()), undefined);
    assert.equal(classifyChat(basic(false), "1")?.kind, "basic-group");
    assert.equal(classifyChat(channel({ megagroup: true, broadcast: false }), "1")?.kind, "supergroup");
    assert.equal(classifyChat(channel(), "1")?.kind, "broadcast");
    assert.equal(classifyChat(channel({ left: true }), "1"), undefined);
    assert.equal(classifyChat(new Api.ChatForbidden({ id, title: "Study" }), "1"), undefined);
    const migrated = basic(false);
    migrated.migratedTo = new Api.InputChannel({ channelId: id, accessHash: hash });
    assert.equal(classifyChat(migrated, "1"), undefined);
});

test("discovery excludes all owner types and incomplete ownership, with no destructive requests", async () =>
{
    for (const record of [
        basic(true),
        channel({ megagroup: true, creator: true }),
        channel({ creator: true }),
        channel({ min: true }),
        basic(),
    ])
    {
        const { adapter, requests } = fakeTelegram(record, record);
        assert.deepEqual(await adapter.discover("1", new AbortController().signal), []);
        assert.deepEqual(requests, []);
    }
});

test("keeps administrator-only membership and rechecks ownership immediately before each leave", async () =>
{
    const reviewed = [
        basic(false), channel({ megagroup: true, adminRights }), channel({ adminRights }),
    ];
    const fresh = [basic(true), channel({ megagroup: true, creator: true }), channel({ min: true })];
    for (const [index, record] of reviewed.entries())
    {
        const { adapter, requests } = fakeTelegram(record, fresh[index]!);
        const [selected] = await adapter.discover("1", new AbortController().signal);
        assert.ok(selected);
        const result = await adapter.clean(selected, () => true);
        assert.equal(result.status, "skipped");
        assert.match(result.detail ?? "", /now owns|could not be verified/);
        assert.equal(requests.length, 1);
        assert.ok(requests[0] instanceof Api.messages.GetChats || requests[0] instanceof Api.channels.GetChannels);
    }
});

test("personal history uses local-only deletion through Telegram continuation", async () =>
{
    const { adapter, requests } = fakeTelegram(person, person);
    const [selected] = await adapter.discover("1", new AbortController().signal);
    assert.ok(selected);
    assert.equal((await adapter.clean(selected, () => true)).status, "successful");
    assert.ok(requests[0] instanceof Api.users.GetUsers);
    assert.equal(requests.length, 3);
    for (const request of requests.slice(1))
    {
        assert.ok(request instanceof Api.messages.DeleteHistory);
        assert.equal(request.revoke, false);
        assert.equal(request.justClear, false);
        assert.equal(request.maxId, 0);
    }
});

test("recognizes expired and revoked authorization and requires a confirmed revoke reply", async () =>
{
    assert.equal(unauthorized({ errorMessage: "SESSION_REVOKED" }), true);
    assert.equal(unauthorized({ errorMessage: "AUTH_KEY_UNREGISTERED" }), true);
    assert.equal(unauthorized(new Error("Network unavailable")), false);
    const success: TelegramClient["invoke"] = async (request) =>
    {
        assert.ok(request instanceof Api.auth.LogOut);
        return new Api.auth.LoggedOut({});
    };
    await revokeAuthorization({ invoke: success });
    const failed: TelegramClient["invoke"] = async () => { throw new Error("Network unavailable"); };
    await assert.rejects(revokeAuthorization({ invoke: failed }), /Network unavailable/);
});

test("reconnects before returning a login code to Telegram after a dropped connection", async () =>
{
    let connected = true;
    let reconnects = 0;
    const client = {
        get connected()
        {
            return connected;
        },
        async connect()
        {
            reconnects++;
            connected = true;
            return true;
        },
        start: async (parameters?: Parameters<TelegramClient["start"]>[0]) =>
        {
            assert.ok(parameters && "phoneNumber" in parameters);
            assert.equal(await parameters.phoneCode(true), "12345");
            assert.equal(connected, true);
        },
        getMe: async () => person,
    };
    const account = await signIn(client, "+15550100123", async (challenge) =>
    {
        assert.equal(challenge.kind, "phone code");
        connected = false;
        return "12345";
    }, () => assert.fail("The challenge should succeed"));

    assert.equal(account.id, id.toString());
    assert.equal(reconnects, 1);
});

test("distinguishes expired verification and connection failures during sign-in", () =>
{
    assert.match(telegramSignInError({ errorMessage: "EMAIL_VERIFY_EXPIRED" }, "Fallback"), /expired/);
    assert.match(telegramSignInError(new Error("Connection to dc 2 was lost"), "Fallback"), /connection.*closed/);
    assert.equal(telegramSignInError(new Error("Unexpected error details"), "Fallback"), "Fallback");
});
