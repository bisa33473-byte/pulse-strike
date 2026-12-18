# Android LAN host

From this directory on Linux, run `bash build.sh ..` with JDK 17, zip, Python 3.9+, Android SDK and environment variables TOOLS (absolute build-tools folder containing aapt, d8, zipalign and apksigner), JAR (absolute platform android-35/android.jar), KEY (your own single-entry PKCS12 keystore), PASSFILE (private password file, same password for key and store). Keep both files outside the project. A different signing key requires uninstalling the previous APK. No signing keys included.

This bundles the parent game's assets and extracts its Frontier rules. Rebuild after game changes. Web deployments must keep Pulse-Strike-LAN.apk beside index.html. Rooms are in memory on the host. No port forwarding. Use trusted private networks only.
