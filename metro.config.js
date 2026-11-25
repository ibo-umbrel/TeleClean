const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.resolver.resolveRequest = (context, moduleName, platform) =>
{
    // Metro needs an explicit mapping for teleproto's package-private platform imports.
    const portablePlatform = /^#platform\/(events|fs|net|storage|system)$/.exec(moduleName);
    if (portablePlatform && /[\\/]teleproto[\\/]platform[\\/]/.test(context.originModulePath))
    {
        const modulePath = path.resolve(path.dirname(context.originModulePath), "..", portablePlatform[1], "browser.js");
        return context.resolveRequest(context, modulePath, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
};
module.exports = config;
