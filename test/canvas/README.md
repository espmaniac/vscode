# Checks of the canvas

They drive the workbench in a browser without a window, by mouse and keyboard, and look at what shows. Unit tests cover the geometry and the state: `canvasModel.test.ts` and `editorCanvas.test.ts`.

```sh
pnpm run build-fast
pnpm run playwright-install chromium      # once
node test/canvas/run.ts                  # all checks
node test/canvas/run.ts docking icons    # some
GPU=1 node test/canvas/run.ts performance
```

- `CHROMIUM_PATH` is for another Chromium than the one of Playwright, `CANVAS_PORT` for another port than 9888.
- Workspaces, screenshots and the log of the server are in `.build/canvas`.
- `performance` prints the times of frames and is not part of all checks: compare them on the same computer.
- Webviews do not load here, and styles can win in another order in the built app. Look at both in the desktop app.
