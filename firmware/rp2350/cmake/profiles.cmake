# Both RP2350A boards use the native Type-C port for CDC. The WS2812 on GPIO 16
# and the downstream PIO-USB port remain inactive, with no pins claimed.
if(BOARDPILOT_PROFILE STREQUAL "usb-c")
    set(BOARDPILOT_BOARD_ID "waveshare.rp2350-usb-c")
    set(BOARDPILOT_CONNECTOR "secondary PIO-USB Type-C female")
elseif(BOARDPILOT_PROFILE STREQUAL "usb-a")
    set(BOARDPILOT_BOARD_ID "waveshare.rp2350-usb-a")
    set(BOARDPILOT_CONNECTOR "secondary PIO-USB Type-A")
else()
    message(FATAL_ERROR "Select BOARDPILOT_PROFILE=usb-c or usb-a")
endif()
