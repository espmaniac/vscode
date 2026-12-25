# The editor as a static site

The editor as files that any static hosting serves, such as GitHub Pages. By itself, the page edits files in the browser. Connected to the server that runs on a computer, it has the files, the terminals, git and the extensions of that computer.

## Run it here

```sh
pnpm run gulp vscode-web                  # the editor for the browser
pnpm run gulp vscode-reh-darwin-arm64     # the server: vscode-reh-<platform>-<arch>
node site/make.ts                        # the site, in .build/site
node site/start.ts
```

The last one prints how to open the site connected to this computer, with a new key each time:

```
Open this link in the browser:

  http://localhost:8080/editor/#connect=127.0.0.1%3A8000&tkn=K7QM-4T9X-2HRD-W8NB

Or choose Connect to Computer at the bottom of the site, and enter:

  Address  127.0.0.1:8000
  Key      K7QM-4T9X-2HRD-W8NB
```

The site takes the key in small letters and without the hyphens too. `node site/check.ts` checks the site in a browser, with the site as a public address.

## Publish it

```sh
pnpm run gulp vscode-web-min
pnpm run gulp vscode-reh-darwin-arm64-min
node site/pack.ts                         # the server without the chat, in .build/site-servers
node site/make.ts                         # the site, with the servers that are packed
```

Upload `.build/site`. Two variables of `node site/make.ts` make it ready for that:

- `SITE_URL=https://name.github.io/editor/` is where it will be. The commands that connect a computer need no address then.
- `SERVERS_URL=https://...` leaves the servers out, and downloads them from there: from the release that has them on GitHub, which is faster than GitHub Pages.

To work with a computer, choose **Connect to Computer** in the status bar of the site, and run the command that it shows there:

```sh
curl -fsSL https://name.github.io/editor/connect.sh | sh    # macOS and Linux
irm https://name.github.io/editor/connect.ps1 | iex         # Windows, in PowerShell
```

Or, with nothing but Python 3.8:

```sh
curl -fsSL https://name.github.io/editor/connect.py | python3 -    # macOS and Linux
irm https://name.github.io/editor/connect.py | python -            # Windows, in PowerShell
```

`connect.py` is a server of its own, of one file. It gives the editor the files, the search, the terminals and clangd of the computer, which the extension `connected-computer` uses. The editor and its extensions run in the browser then, so that there is neither git nor debugging.

`connect.sh` and `connect.ps1` have all of it. They download the server of the version that the site has to `~/.vscodesk`, once, start it, and print the link, the address and the key. There are servers for the systems that `node site/pack.ts` ran on: the scripts know Windows, macOS and Linux, each on x64 and ARM64. From the repository, `node site/start.ts https://name.github.io/editor/` does the same without a download.

- Site and server have to be of the same commit. The page tells if they are not.
- Browsers let a page that is served over https reach the computer it is open on without https, and ask the user first. Any other computer needs an https address, such as one of a tunnel.
- The server takes connections only from the site it is started for (`--connect-from`), and only with the key. **Whoever can change the site can get at the computers that connect to it**: protect it accordingly.
- `site/worker.ts` keeps the files of the editor in the browser until the site has another version.
- TypeScript, JavaScript, HTML, CSS, JSON and Python have suggestions without a computer, from programs that run in the browser. What the others need loads when a file of the language is opened, and most of it runs on a connected computer. The server installs the `defaultExtensions` of `product.json` from Open VSX at its first start, in the background: clangd, Python and ESLint.
- Webviews, such as the Markdown preview, load from the address in `product.json`.
