# Contributing to GhostCAD

Start with `npm ci`, `npm test` and `npm run dev`. Run `npm run build` before submitting changes. Test the example project and an empty project. Include the prompt, expected geometry and a minimal recipe when reporting a CAD issue. Avoid proprietary part data, credentials or full CLI logs.

## Project map

- `server/index.mjs` starts the loopback server. `server/http.mjs` owns the routes, request limits and origin checks.
- `desktop/main.mjs` is the Electron app. `desktop/page.mjs` serves its window with the same handler as the web server, through the app’s own URL scheme. `desktop/path.mjs` gets the PATH and other variables of the login shell.
- `server/agents.mjs` has one entry per agent CLI: its sign-in check, model list, arguments and isolation settings.
- `server/providers.mjs` handles CLI status, model lists, one-shot invocations, timeouts, cancellation and cleanup. Agents run in separate temporary directories.
- `server/command.mjs` finds the program behind a CLI’s name. On Windows it starts what an npm script points to, without a command shell.
- `server/stream.mjs` reads each CLI’s output into progress, an answer or a failure reason. `src/bridge.mjs` receives them in the browser as one JSON object per line.
- `cad/conversation.mjs` builds provider-neutral context and extracts structured responses. `cad/recipe.mjs` contains the [CAD contract](docs/cad.md).
- `cad/engine.mjs` builds and checks solids and exports STEP and STL. `cad/worker.mjs` runs it in a short-lived browser worker. `cad/kernel-node.mjs` supplies the same kernel for tests and prebuilt examples.
- `src/model.mjs` owns project history, branching, parallel runs and local templates. `src/app.jsx` coordinates the chat, active version and viewport.
- `src/steps.mjs` changes the steps of a recipe by hand and describes the changes in words. `src/Steps.jsx` is the list and its form. `src/outline.mjs` draws the selected step without the CAD kernel. A test compares it with the real solid.
- `src/session.mjs` keeps local drafts and agent choices out of portable project files. `src/limits.mjs` tracks CLI limits by agent and model. A retry or handoff must always be an explicit user action.
- `cad/explode.mjs` works out how the bodies of a part come apart. `buildPieces` in `cad/engine.mjs` finds them, and together they must always equal the original solid.
- `src/film.mjs` is the camera work of the videos. `src/video.mjs` draws the frames in several CAD workers and encodes them.
- `src/render.mjs` projects indexed triangles into a CPU depth buffer. `src/canvas.mjs` draws the ground, shadows and scene. The software renderer works without GPU acceleration.
- `server/build.mjs` bundles the UI, worker, offline edition and initial preview meshes.

## Changes

For a new CAD feature, add its data shape, validation and agent instructions together. Test dimensions, topology and volume against a known example. Keep the same operation semantics in the browser and Node.

For a new provider, use a local executable and the provider’s own sign-in flow. Avoid loading credentials into the browser. Separate detection of an executable from a verified session. Prefer a plan to an API login, and mark an API login wherever the agent can be picked. Use initials, not a vendor’s logo. Keep command arguments fixed, pass the design via stdin, and write mock CLI tests. Never charge a real account in CI.

The test suite exercises solid construction, STEP round trips, binary STL, picking, patterns, branch handoff, CLI adapters and HTTP policy. Run `npm run test:bundle` for the production CAD workers and standalone HTML.

The optional browser suite runs with `npx playwright install chromium` followed by `npm run test:browser`. It mocks CLI replies and uses the production CAD worker. The steps test covers editing by hand. The parallel, limits, alternatives and switching tests cover draft recovery, switching subscriptions and comparing models on the same request. `npm run test:desktop` starts the real desktop app with a stand-in CLI and without showing a window. Set `GHOSTCAD_HIDDEN=0` to watch it. `node test/real-clis.mjs codex claude` checks that the CLIs you name are found, without sending a request.
