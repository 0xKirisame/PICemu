#!/usr/bin/env bash
# Fetch the free Microchip MPLAB XC16 compiler for PIC24HJ32GP202 support files and stage the
# subset used by PIC24 Lab in vendor/xc16.
#
# XC16 is Microchip proprietary freeware (not open source) and is NOT part of this repository.
# This script downloads the official installer directly from Microchip for your own use on this
# machine and extracts the needed files without running the graphical installer (which wants to
# write to /Library/Application Support/Microchip/xclm). By using it you accept Microchip's
# XC16 licence (see vendor/xc16/MPLAB_XC16_Compiler_License.txt). Do not redistribute the
# resulting vendor/xc16 directory or an app bundle that contains it.
set -euo pipefail

VERSION="2.10"
DMG_URL="https://ww1.microchip.com/downloads/aemDocuments/documents/DEV/ProductDocuments/SoftwareTools/xc16-v${VERSION}-full-install-osx64-installer.dmg"
DMG_SHA256="db0ac553fbe9a6e903113cafff1f343a692728aa839c28a7bff36a9b6a12de55"
UNPACK_VERSION="0.2.0"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="${ROOT}/vendor/xc16"
if [[ "${1:-}" == "--dest" && -n "${2:-}" ]]; then DEST="$2"; fi

case "$(uname -m)" in
  arm64) UNPACK_ARCH="arm64" ;;
  x86_64) UNPACK_ARCH="x86_64" ;;
  *) echo "Unsupported macOS architecture: $(uname -m)" >&2; exit 1 ;;
esac

WORK="${TMPDIR:-/tmp}/pic24lab-xc16-${VERSION}"
mkdir -p "${WORK}"
cd "${WORK}"

if [[ ! -f xc16.dmg ]]; then
  echo "==> Downloading MPLAB XC16 v${VERSION} installer from Microchip (117 MB)…"
  curl -L --fail --progress-bar -o xc16.dmg "${DMG_URL}"
fi

ACTUAL_SHA="$(shasum -a 256 xc16.dmg | awk '{print $1}')"
if [[ "${ACTUAL_SHA}" != "${DMG_SHA256}" ]]; then
  echo "Unexpected SHA-256 for xc16.dmg: ${ACTUAL_SHA}" >&2
  echo "Expected ${DMG_SHA256}. Delete ${WORK}/xc16.dmg and retry." >&2
  exit 1
fi

if [[ ! -d "ib-unpack-${UNPACK_VERSION}-macos-${UNPACK_ARCH}" ]]; then
  echo "==> Downloading installbuilder-unpacker v${UNPACK_VERSION} (extracts the official installer payload)…"
  curl -L --fail -o ib-unpack.tar.gz \
    "https://github.com/ygzo/installbuilder-unpacker/releases/download/v${UNPACK_VERSION}/ib-unpack-${UNPACK_VERSION}-macos-${UNPACK_ARCH}.tar.gz"
  tar xzf ib-unpack.tar.gz
fi

MNT="/Volumes/MPLAB XC16 C Compiler"
if [[ ! -d "${MNT}" ]]; then
  echo "==> Mounting installer image…"
  hdiutil attach -nobrowse -readonly xc16.dmg >/dev/null
fi
cleanup() { hdiutil detach "${MNT}" >/dev/null 2>&1 || true; }
trap cleanup EXIT

rm -rf XC16Installer.app XC16Installer.app.unpacked
cp -R "${MNT}/xc16-v${VERSION}-osx-installer.app" XC16Installer.app
echo "==> Extracting installer payload (this takes ~15 s)…"
"./ib-unpack-${UNPACK_VERSION}-macos-${UNPACK_ARCH}/bin/ib-unpack" XC16Installer.app >/dev/null
cleanup

P="${WORK}/XC16Installer.app.unpacked/components/compiler/programfileslinux"
if [[ ! -d "${P}" ]]; then echo "Installer payload layout not recognised." >&2; exit 1; fi

echo "==> Staging PIC24HJ32GP202 toolchain subset in ${DEST}"
rm -rf "${DEST}"
mkdir -p "${DEST}/bin/bin" "${DEST}/bin/config/24HJ32GP202" "${DEST}/bin/device_files" \
         "${DEST}/include" "${DEST}/lib" "${DEST}/support/generic/h" \
         "${DEST}/support/PIC24H/h" "${DEST}/support/PIC24H/gld"

for w in xc16-ar xc16-as xc16-bin2hex xc16-cc1 xc16-gcc xc16-ld xc16-nm xc16-objcopy xc16-objdump xc16-ranlib xc16-strip; do
  cp "${P}/bin/${w}" "${DEST}/bin/"
done
cp "${P}/bin/c30_device.info" "${DEST}/bin/"
cp -R "${P}/bin/config/24HJ32GP202/." "${DEST}/bin/config/24HJ32GP202/"
cp "${P}/bin/device_files/24HJ32GP202.info" "${DEST}/bin/device_files/"

for t in elf-cc1 elf-gcc elf-cpp elf-as elf-ld elf-bin2hex elf-nm elf-objdump elf-ar elf-ranlib elf-strip; do
  cp "${P}/bin/bin/${t}" "${DEST}/bin/bin/"
done

cp -R "${P}/include/." "${DEST}/include/"
cp "${P}/lib/libc99-pic30-elf.a" "${P}/lib/libm-elf.a" "${P}/lib/libc99-elf.a" "${P}/lib/libfx-elf.a" "${DEST}/lib/"
cp -R "${P}/support/generic/h/." "${DEST}/support/generic/h/"
cp "${P}/support/PIC24H/h/p24HJ32GP202.h" "${DEST}/support/PIC24H/h/"
cp "${P}/support/PIC24H/gld/p24HJ32GP202.gld" "${DEST}/support/PIC24H/gld/"
cp "${P}/MPLAB_XC16_Compiler_License.txt" "${DEST}/"

chmod +x "${DEST}"/bin/xc16-* "${DEST}"/bin/bin/elf-*
echo "==> Done. XC16 $(du -sh "${DEST}" | awk '{print $1}') staged at ${DEST}"
echo "    Reminder: XC16 is Microchip proprietary freeware — do not redistribute it."
