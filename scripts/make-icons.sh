#!/bin/sh
# Builds the PWA icons from public/favicon.svg (the ResQ mark). Needs rsvg-convert and ImageMagick.
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d)
rsvg-convert -w 1024 -h 1024 public/favicon.svg -o "$T/mark.png"
# any: mark on white, rounded by the OS where needed
convert -size 512x512 xc:'#FFFFFF' \( "$T/mark.png" -resize 320x320 \) -gravity center -composite public/icons/icon-512.png
convert public/icons/icon-512.png -resize 192x192 public/icons/icon-192.png
# maskable: mark inside the 40% safe zone on the app background
convert -size 512x512 xc:'#F4F5FA' \( "$T/mark.png" -resize 250x250 \) -gravity center -composite public/icons/icon-maskable-512.png
# iOS home screen: opaque, no transparency
convert -size 180x180 xc:'#FFFFFF' \( "$T/mark.png" -resize 112x112 \) -gravity center -composite public/icons/apple-touch-icon.png
rm -rf "$T"
