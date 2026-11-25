import { Api, type TelegramClient } from "teleproto";
import type { SentCodeInfo } from "teleproto/client/auth";
import type { SessionChoice } from "../session/storage";
import { errorCode, telegramError } from "./chats";
import { createTelegramClient } from "./client";

export type Connection = ReturnType<typeof createTelegramClient>;
export type ChallengeKind = "phone code" | "password" | "email address" | "email code";
type AccountClient = { getMe(): Promise<Api.User> };

export interface LoginChallenge
{
    readonly kind: ChallengeKind;
    readonly description: string;
    readonly length?: number;
    readonly resendAt?: number;
    readonly resend?: () => Promise<LoginChallenge>;
}

function phoneChallenge(ensureConnected: () => Promise<void>, viaApp?: boolean, info?: SentCodeInfo): LoginChallenge
{
    return {
        kind: "phone code",
        description: viaApp ? "Enter the code Telegram sent to your other device." : "Enter the code Telegram sent you.",
        length: info?.length,
        resendAt: info?.nextType && typeof info.timeout === "number" ? Date.now() + info.timeout * 1000 : undefined,
        resend: info?.nextType ? async () =>
        {
            await ensureConnected();
            const next = await info.resend();
            return phoneChallenge(ensureConnected, next.type === "app", next);
        } : undefined,
    };
}

export async function signIn(
    client: Pick<TelegramClient, "start" | "connected" | "connect"> & AccountClient,
    phone: string,
    ask: (challenge: LoginChallenge) => Promise<string>,
    retryChallenge: (error: Error) => void,
)
{
    let currentChallenge: ChallengeKind | undefined;

    async function ensureConnected()
    {
        // The connection can close while the user switches apps to retrieve a code.
        if (!client.connected)
            await client.connect();
    }

    async function askForAnswer(challenge: LoginChallenge)
    {
        currentChallenge = challenge.kind;
        const answer = await ask(challenge);
        await ensureConnected();
        return answer;
    }

    await client.start({
        phoneNumber: phone,
        phoneCode: (viaApp, info) => askForAnswer(phoneChallenge(ensureConnected, viaApp, info)),
        password: () => askForAnswer({ kind: "password", description: "Enter your Telegram two-step verification password." }),
        emailAddress: () => askForAnswer({ kind: "email address", description: "Telegram requires an email address to continue." }),
        emailVerification: (options) => askForAnswer({
            kind: "email code",
            description: options.emailPattern
                ? `Enter the Telegram code sent to ${options.emailPattern}.`
                : "Enter the code Telegram sent to your email.",
            length: options.codeLength,
        }),
        acceptTermsOfService: async () => false,
        onError: (error) =>
        {
            const code = errorCode(error);
            if (/^(PHONE_CODE_INVALID|PASSWORD_HASH_INVALID|EMAIL_INVALID|CODE_INVALID)$/.test(code) ||
                (code === "EMAIL_NOT_ALLOWED" && currentChallenge === "email address"))
            {
                retryChallenge(error);
                return;
            }
            throw error;
        },
    });
    return readAccount(client);
}

export function telegramSignInError(error: unknown, fallback: string)
{
    const code = errorCode(error);
    if (code.startsWith("RECAPTCHA_CHECK_"))
        return "Telegram requires a CAPTCHA that this version of TeleClean cannot complete.";

    if (error instanceof Error)
    {
        if (error.message === "Telegram requires a payment to send the login code to this number, which only official apps support")
            return "Telegram requires the official app to send a login code to this number.";
        if (error.message.startsWith("No account is registered with this phone number"))
            return "Use a phone number with an existing Telegram account.";
        if (/^(WebSocket was closed|Not connected|Cannot send requests while disconnected\.|WebSocket connection to |Connection to dc \d+ was lost)/.test(error.message))
            return "The connection to Telegram closed. Check your connection and try again.";
        if (error.message === "A personal Telegram account is required.")
            return error.message;
    }
    return telegramError(error, fallback);
}

export async function readAccount(client: AccountClient)
{
    const user = await client.getMe();
    if (user.bot || user.deleted)
        throw new Error("A personal Telegram account is required.");
    return {
        id: user.id.toString(),
        name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "Telegram account",
    };
}

export type Account = Awaited<ReturnType<typeof readAccount>>;

export async function handleSessionChoice(
    choice: SessionChoice,
    actions: { keep(): Promise<void>; revoke(): Promise<void>; remember(): Promise<void> },
)
{
    await actions[choice]();
    await actions.remember();
}

export async function revokeAuthorization(client: Pick<TelegramClient, "invoke">)
{
    const result = await client.invoke(new Api.auth.LogOut(), undefined, { maxRetryCount: 0, timeout: 25_000 });
    if (!(result instanceof Api.auth.LoggedOut))
        throw new Error("Telegram did not confirm revocation.");
}
