#!/bin/sh
#---------------------------------------------------------------------------------------------
#  Copyright (c) Microsoft Corporation. All rights reserved.
#  Licensed under the MIT License. See License.txt in the project root for license information.
#---------------------------------------------------------------------------------------------

# Connects the site of the editor to this computer, on macOS and Linux: curl -fsSL <site>/connect.sh | sh
# Downloads the server of the version that the site has, unless it is there already, and starts it.

set -eu

fail() {
	echo "$1" >&2
	exit 1
}

# A function, so that nothing runs when only a part of the script arrives
main() {
	site="${1:-}"
	[ -n "$site" ] || fail 'Pass the address of the site: curl -fsSL <site>/connect.sh | sh -s <site>'
	site="${site%/}"
	servers="$site/servers"

	case "$(uname -s)-$(uname -m)" in
		Darwin-arm64) target=darwin-arm64 ;;
		Darwin-x86_64)
			target=darwin-x64
			if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
				target=darwin-arm64 # a terminal for Intel on Apple silicon
			fi
			;;
		Linux-x86_64) target=linux-x64 ;;
		Linux-aarch64 | Linux-arm64) target=linux-arm64 ;;
		MINGW* | MSYS* | CYGWIN*) fail "On Windows, run this in PowerShell: irm $site/connect.ps1 | iex" ;;
		*) fail "There is no server for this computer ($(uname -s) $(uname -m)): only for macOS, Linux and Windows, on x64 and ARM64." ;;
	esac
	if [ "${target%-*}" = linux ] && ldd /bin/sh 2>/dev/null | grep -q musl; then
		fail 'There is no server for a Linux without glibc, such as Alpine.'
	fi

	version="$(curl -fsSL "$site/version.txt")" || fail "Cannot reach $site"
	case "$version" in
		'' | *[!0-9a-f]*) fail "$site is not the site of the editor" ;;
	esac

	home="$HOME/.vscodesk"
	server="$home/server-$version"
	if [ ! -d "$server" ]; then
		mkdir -p "$home"
		download="$(mktemp -d "$home/download.XXXXXX")"
		trap 'rm -rf "$download"' EXIT
		trap 'exit 130' INT TERM

		echo "Downloading the server to $home..."
		curl -fL --progress-bar -o "$download/server.tar.gz" "$servers/$target.tar.gz" || fail 'The download failed.'
		mkdir "$download/server"
		tar -xzf "$download/server.tar.gz" -C "$download/server"
		[ -x "$download/server/node" ] || fail 'The download is not complete.'
		mv "$download/server" "$server"
		rm -rf "$download"
		trap - EXIT INT TERM

		# Of the older versions, only one that still runs is needed
		for old in "$home"/server-*; do
			if [ "$old" != "$server" ] && ! pgrep -f "$old/" >/dev/null; then
				rm -rf "$old"
			fi
		done
	fi

	exec "$server/node" "$server/site/start.ts" "$site/"
}

main "$@"
