idf_component_register(SRCS "main.c" "panel.c" "wire.c" "protocol.c" INCLUDE_DIRS "." EMBED_FILES "orbis.bin"
   PRIV_REQUIRES esp_wifi esp_netif esp_event esp_timer nvs_flash mbedtls json esp_driver_usb_serial_jtag)
