import { Api, type TelegramClient } from "teleproto";
import type { Chat, CleaningAdapter, Outcome, Ownership } from "../cleaning/event";

const noRetry = { maxRetryCount: 0, timeout: 25_000 };

export function ownershipOf(entity: Api.TypeChat): Ownership
{
    if (!(entity instanceof Api.Chat || entity instanceof Api.Channel))
        return "unknown";
    if (entity instanceof Api.Channel && entity.min !== false)
        return "unknown";
    if (entity.creator === true) return "owned";
    return entity.creator === false ? "not-owned" : "unknown";
}

export function classifyChat(entity: unknown, selfId: string): Chat | undefined
{
    if (entity instanceof Api.Chat && !entity.left && !entity.deactivated && !entity.migratedTo)
        return { key: `basic-group:${entity.id}`, kind: "basic-group", title: entity.title, usernames: [], ownership: ownershipOf(entity) };

    if (entity instanceof Api.Channel && !entity.left && !entity.monoforum && entity.accessHash)
    {
        const kind = entity.megagroup ? "supergroup" : entity.broadcast ? "broadcast" : undefined;
        if (kind)
            return { key: `${kind}:${entity.id}`, kind, title: entity.title,
                usernames: publicUsernames(entity), ownership: ownershipOf(entity) };
    }

    if (entity instanceof Api.User && entity.id.toString() !== selfId && !entity.self &&
        !entity.deleted && !entity.min && entity.accessHash && !entity.restricted)
    {
        return {
            key: `user:${entity.id}`,
            kind: "user",
            title: [entity.firstName, entity.lastName].filter(Boolean).join(" ") || entity.username || "Telegram user",
            usernames: publicUsernames(entity),
        };
    }
}

function publicUsernames(entity: Api.User | Api.Channel)
{
    return [...new Set([
        ...(entity.username ? [entity.username] : []),
        ...(entity.usernames ?? []).filter((name) => name.active).map((name) => name.username),
    ])];
}

export function errorCode(error: unknown)
{
    if (typeof error === "object" && error && "errorMessage" in error &&
        typeof error.errorMessage === "string")
        return error.errorMessage;
    return "";
}

export function unauthorized(error: unknown)
{
    return /^(AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED(?:_BAN)?)$/.test(errorCode(error));
}

function rateLimit(error: unknown)
{
    if (typeof error === "object" && error && "seconds" in error && typeof error.seconds === "number")
        return `Telegram rate limit. Try again in ${Math.ceil(error.seconds)} seconds.`;
    return /^FLOOD/.test(errorCode(error)) ? "Telegram rate limit. Try again later." : undefined;
}

export function telegramError(error: unknown, fallback: string)
{
    const rateMessage = rateLimit(error);
    if (rateMessage) return rateMessage;
    if (unauthorized(error)) return "This Telegram session expired or was revoked.";
    switch (errorCode(error))
    {
        case "API_ID_INVALID":
        case "CONNECTION_API_ID_INVALID":
        case "API_ID_PUBLISHED_FLOOD": return "Telegram rejected this build's API credentials.";
        case "PHONE_NUMBER_INVALID": return "Telegram rejected this phone number.";
        case "PHONE_NUMBER_BANNED": return "Telegram has banned this phone number.";
        case "PHONE_NUMBER_UNOCCUPIED":
        case "PHONE_NUMBER_APP_SIGNUP_FORBIDDEN": return "Use a phone number with an existing Telegram account.";
        case "PHONE_NUMBER_FLOOD":
        case "PHONE_PASSWORD_FLOOD": return "Too many Telegram sign-in attempts. Try again later.";
        case "PHONE_CODE_INVALID": return "That login code is incorrect.";
        case "PHONE_CODE_EXPIRED":
        case "PHONE_HASH_EXPIRED":
        case "EMAIL_VERIFY_EXPIRED": return "That login verification expired. Start sign-in again.";
        case "PASSWORD_HASH_INVALID": return "That two-step verification password is incorrect.";
        case "EMAIL_INVALID": return "Telegram rejected this email address.";
        case "EMAIL_NOT_ALLOWED": return "Telegram cannot use this email address. Try a different one.";
        case "CODE_INVALID": return "That verification code is incorrect.";
        case "SMS_CODE_CREATE_FAILED": return "Telegram could not send a code by SMS. Open the official Telegram app and try signing in again.";
        case "UPDATE_APP_TO_LOGIN": return "Telegram requires a newer sign-in flow.";
        default: return fallback;
    }
}

type ChatClient = Pick<TelegramClient, "invoke"> & {
    getMe(): Promise<Api.User>;
    iterDialogs(params: Record<string, never>): AsyncIterable<{ entity?: unknown }>;
};

export class TelegramChats implements CleaningAdapter
{
    private readonly references = new Map<string, Api.Chat | Api.Channel | Api.User>();

    constructor(private readonly client: ChatClient)
    {
    }

    async accountId()
    {
        try
        {
            return (await this.client.getMe()).id.toString();
        }
        catch (error)
        {
            if (unauthorized(error)) return null;
            throw error;
        }
    }

    async discover(selfId: string, signal: AbortSignal)
    {
        const chats: Chat[] = [];
        this.references.clear();
        for await (const dialog of this.client.iterDialogs({}))
        {
            if (signal.aborted)
                return [];
            const entity = dialog.entity;
            if (!(entity instanceof Api.Chat || entity instanceof Api.Channel || entity instanceof Api.User))
                continue;
            const chat = classifyChat(entity, selfId);
            if (chat && (chat.kind === "user" || chat.ownership === "not-owned"))
            {
                this.references.set(chat.key, entity);
                chats.push(chat);
            }
        }
        return signal.aborted ? [] : chats;
    }

    async clean(chat: Chat, mayContinue: () => boolean): Promise<Outcome>
    {
        const entity = this.references.get(chat.key);
        if (!entity)
            return { status: "skipped", detail: "The verified Telegram chat is unavailable." };

        let current: Api.TypeChat | Api.TypeUser | undefined;
        try
        {
            if (entity instanceof Api.Chat)
            {
                const response = await this.client.invoke(new Api.messages.GetChats({ id: [entity.id] }), undefined, noRetry);
                current = response.chats.find((item) => item instanceof Api.Chat && item.id.equals(entity.id));
            }
            else if (entity instanceof Api.Channel)
            {
                const response = await this.client.invoke(new Api.channels.GetChannels({ id: [entity] }), undefined, noRetry);
                current = response.chats.find((item) => item instanceof Api.Channel && item.id.equals(entity.id));
            }
            else
            {
                const response = await this.client.invoke(new Api.users.GetUsers({ id: [entity] }), undefined, noRetry);
                current = response.find((item) => item instanceof Api.User && item.id.equals(entity.id));
            }
        }
        catch (error)
        {
            return {
                status: "skipped",
                detail: telegramError(error, chat.kind === "user"
                    ? "Telegram could not verify this conversation."
                    : "Telegram could not verify ownership for this chat."),
                stop: rateLimit(error) ? "rate-limit" : unauthorized(error) ? "authorization"
                    : !errorCode(error) ? "connection" : undefined,
            };
        }

        if (current instanceof Api.Chat || current instanceof Api.Channel)
        {
            const ownership = ownershipOf(current);
            if (ownership === "owned")
                return { status: "skipped", detail: "The signed-in account now owns this chat." };
            if (ownership === "unknown")
                return { status: "skipped", detail: "Telegram ownership could not be verified." };
        }
        if (classifyChat(current, "")?.key !== chat.key)
        {
            return { status: "skipped", detail: current || chat.kind === "user"
                ? "The reviewed chat is unavailable or its type changed."
                : "Telegram ownership could not be verified." };
        }
        if (!mayContinue())
            return { status: "not attempted" };

        let historyStarted = false;
        try
        {
            if (current instanceof Api.Chat)
            {
                await this.client.invoke(new Api.messages.DeleteChatUser({
                    chatId: current.id,
                    userId: new Api.InputUserSelf(),
                }), undefined, noRetry);
            }
            else if (current instanceof Api.Channel)
            {
                await this.client.invoke(new Api.channels.LeaveChannel({ channel: current }), undefined, noRetry);
            }
            else if (current instanceof Api.User)
            {
                const request = new Api.messages.DeleteHistory({
                    peer: current,
                    maxId: 0,
                    justClear: false,
                    revoke: false,
                });
                while (mayContinue())
                {
                    const result = await this.client.invoke(request, undefined, noRetry);
                    if (result.offset <= 0)
                        return { status: "successful" };
                    historyStarted = true;
                    if (mayContinue())
                        await new Promise((resolve) => setTimeout(resolve, 1200));
                }
                return historyStarted
                    ? { status: "uncertain", detail: "History deletion was interrupted before Telegram confirmed completion." }
                    : { status: "not attempted" };
            }
            return { status: "successful" };
        }
        catch (error)
        {
            const code = errorCode(error);
            if (code === "USER_CREATOR")
                return { status: "skipped", detail: "Telegram reports that the signed-in account owns this chat." };
            const rateMessage = rateLimit(error);
            const expired = unauthorized(error);
            const clearRejection = code && typeof error === "object" && error && "code" in error &&
                typeof error.code === "number" && error.code >= 400 && error.code < 500;
            const uncertain = historyStarted || !(clearRejection || rateMessage || expired);
            return {
                status: uncertain ? "uncertain" : "failed",
                detail: telegramError(error, uncertain
                    ? "Telegram could not confirm the outcome. Review the chat before trying again."
                    : "Telegram rejected this operation."),
                stop: rateMessage ? "rate-limit" : expired ? "authorization" : uncertain ? "connection" : undefined,
            };
        }
    }
}
