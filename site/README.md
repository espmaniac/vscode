# The editor as a static site

The editor as files that any static hosting serves, such as GitHub Pages. By itself, the page edits files in the browser. Connected to the server that runs on a computer, it has the files, the terminals, git and the extensions of that computer.

## Run it here

```sh
pnpm run gulp vscode-web                  # the editor for the browser
pnpm run gulp vscode-reh-darwin-arm64     # the server: vscode-reh-<platform>-<arch>
node site/make.ts                        # the site, in .build/site
node site/start.ts
```

The last one prints a link that opens the site connected to this computer. Its key is a new one each time. `node site/check.ts` checks the site in a browser, with the site as a public address.

## Publish it

Upload `.build/site`. To work with a computer, run `node site/start.ts https://name.github.io/editor/` there, and open the link that it prints. The user can also choose **Connect to Computer** in the status bar of the site and paste the link.

- Site and server have to be of the same commit. The page tells if they are not.
- Browsers let a page that is served over https reach the computer it is open on without https, and ask the user first. Any other computer needs an https address, such as one of a tunnel.
- The server takes connections only from the site it is started for (`--connect-from`), and only with the key. **Whoever can change the site can get at the computers that connect to it**: protect it accordingly.
- Webviews, such as the Markdown preview, load from the address in `product.json`.
