import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [platform, profile, ...extraArguments] = process.argv.slice(2);
if (!["android", "ios"].includes(platform) ||
    !["development", "preview", "production"].includes(profile) ||
    extraArguments.length > 0)
{
    console.error("Choose android or ios and a development, preview, or production profile.");
    process.exit(1);
}

const cwd = fileURLToPath(new URL("../", import.meta.url));
const env = { ...process.env };
const git = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd, encoding: "utf8" });
if (git.error && git.error.code !== "ENOENT")
    throw git.error;
if (git.stdout?.trim() !== "true")
{
    env.EAS_NO_VCS = "1";
    env.EAS_PROJECT_ROOT = cwd;
}

const args = ["--yes", "eas-cli@latest", "build", "--platform", platform, "--profile", profile];
const options = { cwd, env, stdio: "inherit" };
// Windows installs pnpx as a command script. The platform and profile are allowlisted above.
const result = process.platform === "win32"
    ? spawnSync(`pnpx.cmd ${args.join(" ")}`, { ...options, shell: true })
    : spawnSync("pnpx", args, options);
if (result.error)
    throw result.error;
process.exitCode = result.status ?? 1;
