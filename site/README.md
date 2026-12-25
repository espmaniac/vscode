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

Upload `.build/site`. With `SERVERS_URL=https://...`, `node site/make.ts` leaves the servers out and lets `connect.sh` download them from that address, such as the one of a release on GitHub, which is faster than GitHub Pages. To work with a computer, choose **Connect to Computer** in the status bar of the site, and run the command that it shows there:

```sh
curl -fsSL https://name.github.io/editor/connect.sh | sh -s https://name.github.io/editor/
```

It downloads the server of the version that the site has to `~/.vscodesk`, once, starts it, and prints the link, the address and the key. A site offers servers for the kinds of computers that it was packed on: `connect.sh` knows Macs with Apple silicon and Linux on x64. From the repository, `node site/start.ts https://name.github.io/editor/` does the same without a download.

- Site and server have to be of the same commit. The page tells if they are not.
- Browsers let a page that is served over https reach the computer it is open on without https, and ask the user first. Any other computer needs an https address, such as one of a tunnel.
- The server takes connections only from the site it is started for (`--connect-from`), and only with the key. **Whoever can change the site can get at the computers that connect to it**: protect it accordingly.
- Webviews, such as the Markdown preview, load from the address in `product.json`.
