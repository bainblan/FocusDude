#!/bin/sh
# Builds the window reader for both kinds of Mac. Needs Xcode's command line tools.
set -e
cd "$(dirname "$0")/.."
mkdir -p build/mac
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macos12.0" mac/windows.swift -o "build/mac/windows-$arch"
done
lipo -create build/mac/windows-arm64 build/mac/windows-x86_64 -output build/mac/windows
