# Contributing to GhostCAD

Start with `npm ci`, `npm test` and `npm run dev`. Run `npm run build` before submitting changes. Test the example project and an empty project. Include the prompt, expected geometry and a minimal recipe when reporting a CAD issue. Avoid proprietary part data, credentials or full CLI logs.

## Project map

- `server/index.mjs` starts the loopback server. `server/http.mjs` owns the routes, request limits and origin checks.
- `server/providers.mjs` handles CLI status, one-shot invocations, timeouts, cancellation and cleanup. Agents run in separate temporary directories.
- `server/stream.mjs` reads each CLI’s output into progress, an answer or a failure reason. `src/bridge.mjs` receives them in the browser as one JSON object per line.
- `cad/conversation.mjs` builds provider-neutral context and extracts structured responses. `cad/recipe.mjs` contains the [CAD contract](docs/cad.md).
- `cad/engine.mjs` builds and checks solids and exports STEP and STL. `cad/worker.mjs` runs it in a short-lived browser worker. `cad/kernel-node.mjs` supplies the same kernel for tests and prebuilt examples.
- `src/model.mjs` owns project history, branching, parallel runs and local templates. `src/app.jsx` coordinates the chat, active version and viewport.
- `src/render.mjs` projects indexed triangles into a CPU depth buffer. `src/canvas.mjs` draws the ground, shadows and scene. The software renderer works without GPU acceleration.
- `server/build.mjs` bundles the UI, worker, offline edition and initial preview meshes.

## Changes

For a new CAD feature, add its data shape, validation and agent instructions together. Test dimensions, topology and volume against a known example. Keep the same operation semantics in the browser and Node.

For a new provider, use a local executable and the provider’s own sign-in flow. Avoid loading credentials into the browser. Separate detection of an executable from a verified session. Keep command arguments fixed, pass the design via stdin, and write mock CLI tests. Never charge a real account in CI.

The test suite exercises solid construction, STEP round trips, binary STL, picking, patterns, branch handoff, CLI adapters and HTTP policy. The optional browser suite runs with `npx playwright install chromium` followed by `npm run test:browser`. It mocks CLI replies and uses the production CAD worker. `test/browser-parallel.mjs` covers several agents at work.
