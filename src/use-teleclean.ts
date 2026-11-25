import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AppState } from "react-native";
import { CleaningEvent, emptyCounts, findChats, interruptedSummary, type Category, type Chat, type Counts, type Summary } from "./cleaning/event";
import { sessionStorage, verifyDevice } from "./native/device";
import { defaultRememberChoice, type Preference, type SessionChoice } from "./session/storage";
import { createTelegramClient } from "./telegram/client";
import { telegramConfiguration } from "./telegram/configuration";
import { TelegramChats, telegramError, unauthorized } from "./telegram/chats";
import { handleSessionChoice, readAccount, revokeAuthorization, signIn, telegramSignInError, type Account, type Connection, type LoginChallenge } from "./telegram/session";

type Screen = "boot" | "unlock" | "login" | "home" | "settings" | "configure" | "discovering" | "review" | "running" | "results";
type Dialog = "confirm" | "choice" | "discard" | "revoke" | "revoke-failure" | "erase" | "storage";

export function useTeleClean()
{
    const [screen, setScreen] = useState<Screen>("boot");
    const [dialog, setDialog] = useState<Dialog>();
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const [active, setActive] = useState(AppState.currentState === "active" || AppState.currentState === null);
    const foreground = useRef(active);
    const connection = useRef<Connection | null>(null);
    const [account, setAccount] = useState<Account>();
    const [message, setMessage] = useState("");
    const [preference, setPreference] = useState<Preference>("ask");
    const [remembered, setRemembered] = useState(defaultRememberChoice);
    const [deferredChoice, setDeferredChoice] = useState<Preference>();
    const [challenge, setChallenge] = useState<LoginChallenge>();
    const prompt = useRef<{ accept(value: string): void; cancel(): void } | null>(null);
    const cancelLogin = useRef(false);
    const scan = useRef<AbortController | null>(null);
    const [keyword, setKeyword] = useState("");
    const [category, setCategory] = useState<Category | "all">("groups");
    const [event, setEvent] = useState<CleaningEvent>();
    const adapter = useRef<TelegramChats | undefined>(undefined);
    const running = useRef<CleaningEvent | undefined>(undefined);
    const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
    const [confirmed, setConfirmed] = useState<readonly Chat[]>([]);
    const [summary, setSummary] = useState<Summary>();
    const [sessionHandled, setSessionHandled] = useState(false);
    const [progress, setProgress] = useState<Counts>(emptyCounts(0));
    const [current, setCurrent] = useState<Chat>();
    const revoked = useRef(false);

    function initialize()
    {
        return Promise.all([sessionStorage.preference(), sessionStorage.hasSession()])
            .then(([saved, hasSession]) =>
            {
                setPreference(saved);
                setScreen(hasSession ? "unlock" : "login");
                setMessage("");
            })
            .catch(() => setMessage("Secure device storage is unavailable. Unlock your device and retry."));
    }

    useEffect(() =>
    {
        void initialize();
        const subscription = AppState.addEventListener("change", (state) =>
        {
            foreground.current = state === "active";
            setActive(foreground.current);
            if (state !== "active")
            {
                running.current?.stop();
                scan.current?.abort();
            }
        });
        return () => subscription.remove();
    }, []);

    async function exclusive(operation: () => Promise<void>)
    {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setMessage("");
        try
        {
            await operation();
        }
        catch (error)
        {
            setMessage(telegramError(error, "The operation could not be completed. Try again."));
        }
        finally
        {
            busyRef.current = false;
            setBusy(false);
        }
    }

    async function dispose()
    {
        const previous = connection.current;
        connection.current = null;
        adapter.current = undefined;
        if (previous)
            await previous.client.destroy();
    }

    function resetEvent()
    {
        adapter.current = undefined;
        setEvent(undefined);
        setRemoved(new Set());
        setConfirmed([]);
        setCurrent(undefined);
        setSummary(undefined);
        setSessionHandled(false);
    }

    async function localSignOut(clearPreference = false)
    {
        await sessionStorage.forgetSession();
        if (clearPreference)
        {
            await sessionStorage.resetPreference();
            setPreference("ask");
        }
        resetEvent();
        setAccount(undefined);
        setDialog(undefined);
        setScreen("login");
        await dispose();
    }

    async function completeSession(choice: SessionChoice, remember: boolean, showResults = false)
    {
        const currentConnection = connection.current;
        if (!currentConnection)
        {
            setMessage("Unlock the Telegram session before choosing what to do with it.");
            return;
        }
        try
        {
            await handleSessionChoice(choice, {
                keep: async () =>
                {
                    await sessionStorage.saveSession(currentConnection.session.save());
                    await sessionStorage.clearRecovery();
                },
                revoke: async () =>
                {
                    if (!revoked.current)
                    {
                        try
                        {
                            await revokeAuthorization(currentConnection.client);
                        }
                        catch (error)
                        {
                            if (!unauthorized(error))
                                throw error;
                        }
                        revoked.current = true;
                    }
                    await sessionStorage.forgetSession();
                },
                remember: async () =>
                {
                    try
                    {
                        await sessionStorage.remember(choice, remember);
                        if (remember) setPreference(choice);
                    }
                    catch
                    {
                        setMessage("The session choice was applied. Secure storage could not remember the preference.");
                    }
                },
            });
            if (showResults) setSessionHandled(true);
            else resetEvent();
            setDialog(undefined);
            await dispose();
            if (choice === "revoke")
                setAccount(undefined);
            if (showResults)
                setScreen("results");
            else if (choice === "keep")
                setScreen("home");
            else setScreen("login");
        }
        catch (error)
        {
            setDialog(choice === "revoke" ? "revoke-failure" : "storage");
            setMessage(choice === "revoke" && revoked.current
                ? "Telegram signed this app out. Local removal still needs to finish."
                : telegramError(error, choice === "revoke" ? "Telegram did not confirm revocation." : "Secure storage could not retain the session."));
        }
    }

    async function offerSessionChoice(saved: Preference)
    {
        if (!foreground.current)
        {
            setDeferredChoice(saved);
            return;
        }
        setRemembered(defaultRememberChoice);
        if (saved === "ask")
            setDialog("choice");
        else
            await completeSession(saved, false, true);
    }

    const applyDeferredChoice = useEffectEvent((saved: Preference) =>
    {
        void exclusive(async () =>
        {
            setDeferredChoice(undefined);
            await offerSessionChoice(saved);
        });
    });

    useEffect(() =>
    {
        if (active && !busy && deferredChoice)
        {
            const task = setTimeout(() => applyDeferredChoice(deferredChoice), 0);
            return () => clearTimeout(task);
        }
    }, [active, busy, deferredChoice]);

    async function openSession()
    {
        if (connection.current)
            return connection.current;
        if (!telegramConfiguration())
        {
            setMessage("This build needs a Telegram API ID and hash.");
            return undefined;
        }
        const denied = await verifyDevice("Unlock TeleClean");
        if (denied)
        {
            setMessage(denied);
            return undefined;
        }
        const serialized = await sessionStorage.readSession();
        if (!serialized)
        {
            await localSignOut();
            return undefined;
        }
        let restored: Connection;
        try
        {
            restored = createTelegramClient(serialized);
        }
        catch
        {
            await localSignOut();
            setMessage("The stored Telegram session could not be restored. Sign in again.");
            return undefined;
        }
        try
        {
            await restored.client.connect();
            const verified = await readAccount(restored.client);
            connection.current = restored;
            revoked.current = false;
            setAccount(verified);
            return restored;
        }
        catch (error)
        {
            await restored.client.destroy();
            if (unauthorized(error))
                await localSignOut();
            setMessage(telegramError(error, "Telegram could not verify the stored session. Check your connection and retry."));
        }
    }

    function unlock()
    {
        return exclusive(async () =>
        {
            const opened = await openSession();
            if (!opened) return;
            const verified = await readAccount(opened.client);
            const pending = await sessionStorage.recovery(verified.id);
            if (pending)
            {
                setSummary(interruptedSummary(pending));
                setScreen("results");
                await offerSessionChoice(preference);
            }
            else setScreen("home");
        });
    }

    function login(phone: string)
    {
        return exclusive(async () =>
        {
            if (!/^\+[1-9]\d{6,14}$/.test(phone))
            {
                setMessage("Enter a phone number with its country code, for example +998901234567.");
                return;
            }
            const candidate = createTelegramClient();
            cancelLogin.current = false;
            let verificationStarted = false;
            let verified: Account;
            try
            {
                verified = await signIn(candidate.client, phone, (next) => new Promise<string>((accept, reject) =>
                {
                    if (cancelLogin.current)
                    {
                        reject(new Error("AUTH_USER_CANCEL"));
                        return;
                    }
                    verificationStarted = true;
                    prompt.current = { accept, cancel: () => reject(new Error("AUTH_USER_CANCEL")) };
                    setChallenge(next);
                }), (error) => setMessage(telegramSignInError(error, "Telegram rejected the verification. Try again.")));
            }
            catch (error)
            {
                await candidate.client.destroy().catch(() => {});
                if (!cancelLogin.current)
                    setMessage(telegramSignInError(error, verificationStarted
                        ? "TeleClean could not finish verification. Start sign-in again and use the newest code."
                        : "TeleClean could not start Telegram sign-in. Try again."));
                return;
            }
            finally
            {
                prompt.current = null;
                setChallenge(undefined);
            }
            connection.current = candidate;
            revoked.current = false;
            setAccount(verified);
            if (cancelLogin.current)
            {
                await completeSession("revoke", false);
                return;
            }
            try
            {
                await sessionStorage.saveSession(candidate.session.save());
                setScreen("home");
            }
            catch
            {
                setScreen("home");
                setDialog("storage");
                setMessage("Telegram signed you in. Secure storage could not save the session.");
            }
        });
    }

    function answer(value: string)
    {
        const pending = prompt.current;
        if (!pending) return;
        prompt.current = null;
        setChallenge(undefined);
        setMessage("");
        pending.accept(value);
    }

    function cancelSignIn()
    {
        cancelLogin.current = true;
        prompt.current?.cancel();
        prompt.current = null;
        setChallenge(undefined);
    }

    function startCleaning()
    {
        return exclusive(async () =>
        {
            if (!await openSession()) return;
            resetEvent();
            setKeyword("");
            setCategory("groups");
            setScreen("configure");
        });
    }

    function discover()
    {
        return exclusive(async () =>
        {
            const client = connection.current?.client;
            if (!client || !account || !keyword.trim()) return;
            resetEvent();
            const controller = new AbortController();
            scan.current = controller;
            setScreen("discovering");
            try
            {
                const telegram = new TelegramChats(client);
                const chats = await telegram.discover(account.id, controller.signal);
                if (controller.signal.aborted) return;
                const matches = findChats(chats, keyword, category);
                adapter.current = telegram;
                setEvent(new CleaningEvent(account.id, matches));
                setScreen("review");
            }
            catch (error)
            {
                if (unauthorized(error)) await localSignOut();
                if (!controller.signal.aborted)
                    setMessage(telegramError(error, "Telegram could not load your chats. Check your connection and retry."));
            }
            finally
            {
                scan.current = null;
                setScreen((currentScreen) => currentScreen === "discovering" ? "configure" : currentScreen);
            }
        });
    }

    function confirm()
    {
        if (busyRef.current) return;
        const snapshot = event?.confirm();
        if (!snapshot) return;
        setConfirmed(snapshot);
        setDialog("confirm");
    }

    function cancelConfirmation()
    {
        event?.cancelConfirmation();
        setConfirmed([]);
        setDialog(undefined);
    }

    function execute()
    {
        return exclusive(async () =>
        {
            const cleaning = event;
            const telegram = adapter.current;
            if (!cleaning || !telegram || !confirmed.length) return;
            setDialog(undefined);
            const denied = await verifyDevice("Confirm TeleClean actions");
            if (denied || !foreground.current)
            {
                cancelConfirmation();
                setMessage(denied ?? "Return to TeleClean and confirm the selection again.");
                return;
            }
            setProgress(emptyCounts(confirmed.length));
            setScreen("running");
            running.current = cleaning;
            try
            {
                const result = await cleaning.run(
                    telegram,
                    () => foreground.current,
                    (record) => sessionStorage.saveRecovery(record),
                    (chat, counts) =>
                    {
                        setCurrent(chat);
                        setProgress(counts);
                    },
                );
                if (!result) return;
                setMessage("");
                setSummary(result);
                setScreen("results");
                if (result.expired)
                {
                    await sessionStorage.forgetSession();
                    await dispose();
                    setAccount(undefined);
                    setSessionHandled(true);
                    setMessage("This Telegram session expired or was revoked. Sign in to use TeleClean again.");
                }
                else await offerSessionChoice(preference);
            }
            finally
            {
                running.current = undefined;
            }
        });
    }

    function choose(choice: SessionChoice, save = remembered)
    {
        return exclusive(async () =>
        {
            if (connection.current || await openSession())
                await completeSession(choice, save);
        });
    }

    return {
        screen, setScreen, dialog, setDialog, busy, active, account, message, setMessage, preference,
        remembered, setRemembered, challenge, setChallenge, keyword, setKeyword, category, setCategory,
        event, removed, confirmed, summary, progress, current, initialize, unlock, login, answer, cancelSignIn,
        sessionHandled,
        finishResults: () =>
        {
            resetEvent();
            setScreen(account ? "home" : "login");
        },
        startCleaning, discover, cancelScan: () => scan.current?.abort(), resetEvent,
        toggle: (key: string) =>
        {
            event?.toggle(key);
            if (event) setRemoved(new Set(event.removed));
        },
        confirm, cancelConfirmation, execute,
        stop: () =>
        {
            running.current?.stop();
            setMessage("Stopping after the current Telegram request…");
        },
        choose,
        erase: () => exclusive(() => localSignOut(true)),
        resetPreference: () => exclusive(async () =>
        {
            await sessionStorage.resetPreference();
            setPreference("ask");
        }),
    };
}
