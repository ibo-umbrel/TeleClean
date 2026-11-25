const { withAppBuildGradle } = require("expo/config-plugins");

const marker = "// TeleClean Windows CMake object paths";
const configuration = `
${marker}
if (System.getProperty("os.name").toLowerCase(java.util.Locale.ROOT).startsWith("win")) {
    androidComponents {
        finalizeDsl { androidDsl ->
            androidDsl.defaultConfig.externalNativeBuild.cmake.arguments.add("-DCMAKE_OBJECT_PATH_MAX=250")
        }
    }
}
`;

module.exports = function withShortAndroidObjectPaths(config)
{
    return withAppBuildGradle(config, (androidConfig) =>
    {
        if (!androidConfig.modResults.contents.includes(marker))
            androidConfig.modResults.contents += configuration;
        return androidConfig;
    });
};
