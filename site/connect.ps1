#---------------------------------------------------------------------------------------------
#  Copyright (c) Microsoft Corporation. All rights reserved.
#  Licensed under the MIT License. See License.txt in the project root for license information.
#---------------------------------------------------------------------------------------------

# Connects the site of the editor to this computer, on Windows: irm <site>/connect.ps1 | iex
# Downloads the server of the version that the site has, unless it is there already, and starts it.

param([string] $Site = '')

# With iex, what is set outside of a scope stays in the session of the user, and `exit` closes the window: hence `throw`
& {
	$ErrorActionPreference = 'Stop'
	if (-not $Site) {
		throw 'Pass the address of the site: & ([scriptblock]::Create((irm <site>/connect.ps1))) <site>'
	}
	$Site = $Site.TrimEnd('/')
	$servers = "$Site/servers"

	$architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
	$target = switch ($architecture) {
		'AMD64' { 'win32-x64' }
		'ARM64' { 'win32-arm64' }
		default { throw "There is no server for this computer ($architecture): only for x64 and ARM64." }
	}

	# These come with Windows. Git has a tar of its own, which does not take the paths of Windows
	$curl = "$env:SystemRoot\System32\curl.exe"
	$tar = "$env:SystemRoot\System32\tar.exe"
	if (-not (Test-Path $curl) -or -not (Test-Path $tar)) {
		throw 'This needs Windows 10 of 2018 (version 1803) or newer.'
	}

	$version = (& $curl -fsSL "$Site/version.txt") -join ''
	if ($LASTEXITCODE -ne 0) {
		throw "Cannot reach $Site"
	}
	if ($version -cnotmatch '^[0-9a-f]+$') {
		throw "$Site is not the site of the editor"
	}

	$folder = Join-Path $HOME '.vscodesk'
	$server = Join-Path $folder "server-$version"
	if (-not (Test-Path $server)) {
		$download = Join-Path $folder "download-$PID"
		try {
			New-Item -ItemType Directory -Force "$download\server" | Out-Null
			Write-Host "Downloading the server to $folder..."
			& $curl -fL --progress-bar -o "$download\server.tar.gz" "$servers/$target.tar.gz"
			if ($LASTEXITCODE -ne 0) {
				throw 'The download failed.'
			}
			& $tar -xzf "$download\server.tar.gz" -C "$download\server"
			if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$download\server\node.exe")) {
				throw 'The download is not complete.'
			}
			Move-Item "$download\server" $server
		} finally {
			Remove-Item -Recurse -Force $download -ErrorAction SilentlyContinue
		}

		# Of the older versions, only one that still runs is needed
		foreach ($old in Get-ChildItem $folder -Directory -Filter 'server-*' | Where-Object { $_.FullName -ne $server }) {
			if (-not (Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$($old.FullName)\*" })) {
				Remove-Item -Recurse -Force $old.FullName -ErrorAction SilentlyContinue
			}
		}
	}

	& "$server\node.exe" "$server\site\start.ts" "$Site/"
}
