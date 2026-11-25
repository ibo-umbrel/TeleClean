import { Api, type TelegramClient } from "teleproto";
import type { SentCodeInfo } from "teleproto/client/auth";
import type { SessionChoice } from "../session/storage";
import { createTelegramClient } from "./client";

export type Connection = ReturnType<typeof createTelegramClient>;
export type ChallengeKind = "phone code" | "password" | "email address" | "email code";

export interface LoginChallenge
{
    readonly kind: ChallengeKind;
    readonly description: string;
    readonly length?: number;
    readonly resendAt?: number;
    readonly resend?: () => Promise<LoginChallenge>;
}

function phoneChallenge(viaApp?: boolean, info?: SentCodeInfo): LoginChallenge
{
    return {
        kind: "phone code",
        description: viaApp ? "Enter the code Telegram sent to your other device." : "Enter the code Telegram sent you.",
        length: info?.length,
        resendAt: info?.nextType && typeof info.timeout === "number" ? Date.now() + info.timeout * 1000 : undefined,
        resend: info?.nextType ? async () =>
        {
            const next = await info.resend();
            return phoneChallenge(next.type === "app", next);
        } : undefined,
    };
}

export async function signIn(
    connection: Connection,
    phone: string,
    ask: (challenge: LoginChallenge) => Promise<string>,
    retryChallenge: (error: Error) => void,
)
{
    await connection.client.start({
        phoneNumber: phone,
        phoneCode: (viaApp, info) => ask(phoneChallenge(viaApp, info)),
        password: () => ask({ kind: "password", description: "Enter your Telegram two-step verification password." }),
        emailAddress: () => ask({ kind: "email address", description: "Telegram requires an email address to continue." }),
        emailVerification: (options) => ask({
            kind: "email code",
            description: options.emailPattern
                ? `Enter the Telegram code sent to ${options.emailPattern}.`
                : "Enter the code Telegram sent to your email.",
            length: options.codeLength,
        }),
        acceptTermsOfService: async () => false,
        onError: (error) =>
        {
            if ("errorMessage" in error && typeof error.errorMessage === "string" &&
                /^(PHONE_CODE_INVALID|PASSWORD_HASH_INVALID|EMAIL_INVALID|CODE_INVALID)$/.test(error.errorMessage))
            {
                retryChallenge(error);
                return;
            }
            throw error;
        },
    });
    return readAccount(connection.client);
}

export async function readAccount(client: Pick<TelegramClient, "getMe">)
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
