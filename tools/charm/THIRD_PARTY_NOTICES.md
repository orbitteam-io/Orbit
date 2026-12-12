# Orbit Charm · components of the ESP32-S3 pilot

Orbit by Cyryx Labs LLC. The repository license and required notice apply to original Orbit work. No other product's firmware, avatar, sounds or server code are part of this pilot.

- ESP-IDF 5.5.2 and its ESP32-S3 components. See the SDK license and component-specific notices at https://github.com/espressif/esp-idf/tree/v5.5.2.
- The official Waveshare ESP32-S3 Touch LCD 1.83 board support package 2.0.0 and its Espressif display, touch, codec, Wi-Fi and WebSocket dependencies. See the exact versions in `dependencies.lock` and the corresponding bundled notices.
- The Espressif audio codec package, including its Opus support, is for use exclusively with Espressif products. Its Espressif Modified MIT notice is included in the package. Do not reuse its binaries on other chip families.
- LVGL, the integrated QR code generator, Montserrat, Font Awesome 5 and cJSON retain their own terms. The firmware archive carries their notices.

The Python programs depend on esptool, pyserial and websockets installed separately. The optional local test invokes an existing FFmpeg installation. Neither these executables nor any credentials or flash backups are distributed in the firmware archive.

The Orbis paintings and LED renderer are Orbit assets. The build step uses the separately installed @napi-rs/canvas package to render the compact display data. Its native code is not linked into the firmware.
