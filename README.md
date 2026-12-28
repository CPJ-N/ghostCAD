# GhostCAD

[Website](https://cpj-n.github.io/ghostCAD/) · [Download](https://github.com/CPJ-N/ghostCAD/releases) · [Run from source](#run-the-desktop-app) · [Template demo without connected agents](https://cpj-n.github.io/ghostCAD/demo/)

Design mechanical parts and assemblies in a conversation. Ask one agent for a first pass, switch to another for a revision, then inspect the result in 3D and export a STEP solid or an STL mesh. GhostCAD is an open-source local app with no GhostCAD account, token store or paid plan.

The workflow is inspired by [T3 Code](https://github.com/pingdotgg/t3code). The agent specifies the geometry. GhostCAD builds and checks it with [Replicad](https://replicad.xyz/) and OpenCascade. Every part is a readable list of steps. Describe a change in chat, or change a step yourself.

GhostCAD is an independent project. It is not affiliated with, endorsed by or sponsored by the makers of the agents it can run.

![The example motor mount rendered by GhostCAD, with support ribs, recessed slots and a central bore](docs/motor-mount.png)

## Run the desktop app

[Download the beta](https://github.com/CPJ-N/ghostCAD/releases) for macOS, Windows or Linux, or run it from source.

Use Node.js 22.13 or newer and npm. GhostCAD runs on macOS, Windows and Linux. Every change is tested on all three. Install the agent CLIs on the same system: on Windows, GhostCAD does not see one that is installed inside WSL.

```sh
npm ci
npm run desktop
```

`npm run package` builds an installable app in `release/`: a DMG on macOS, an installer on Windows, or a `.deb` and an AppImage on Linux. The macOS app is not signed with an Apple Developer ID, so a copy downloaded from the internet is blocked by Gatekeeper until you allow it in System Settings. A copy you build yourself opens normally. The Windows installer is not signed either, so SmartScreen can warn about a downloaded copy.

On macOS and Linux, the app reads your login shell’s settings, so it finds the same agent CLIs as your terminal and uses the same proxy. It opens no network port. Quitting asks first if an agent is still working.

### Run the local server in a browser

The desktop app and the local server can both use Claude Code, Codex and other agent CLIs installed on your computer. The hosted template demo cannot access those CLIs. After running `npm ci`, start the local server with the following command.

```sh
npm run dev
```

Open [127.0.0.1:3210](http://127.0.0.1:3210). Use `PORT=3211 npm run dev` to choose another port. Keep using the same browser and address to see saved projects. The desktop app has its own storage. To move a project between them, export it as a **GhostCAD project** and import it on the other side.

Open **Theme** beside **Export** to choose **Light**, **Dark**, or **System**. System follows your device and is the default. Your choice is saved locally. To change the part’s finish separately, open **Display style** in the viewport.

The first project is a worked example with two prebuilt revisions. No AI request is sent on launch. Start a **New project** or continue from any version.

### Choose an agent

Install only the CLIs you want. Use the vendor’s sign-in flow in your terminal. Open **Agent settings** in the Chat header and select **Refresh**. Choose the agent for your next request from the model picker in the composer.

| Agent | Install | Sign in |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/auth/) | `npm install -g @openai/codex` | `codex login` with ChatGPT |
| [Claude Code](https://code.claude.com/docs/en/cli-reference) | `npm install -g @anthropic-ai/claude-code` | `claude auth login` with your Claude account |
| [Antigravity](https://antigravity.google/docs/cli/headless) | [Google’s installer](https://antigravity.google/docs/install) | `agy login` with Google |
| [Grok Build](https://docs.x.ai/build/overview) | `npm install -g @xai-official/grok` | `grok login` |
| [OpenCode](https://opencode.ai/docs/cli) | `npm install -g opencode-ai` | `opencode auth login` with a provider |
| [Muse Code](https://dev.meta.ai/docs/muse-code) | `curl -fsSL https://dev.meta.ai/install.sh \| bash` | `muse login` with Meta |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) | `npm install -g @github/copilot` | `copilot login` |

Use current CLI releases. The CLI must be on the server’s PATH. Each provider controls access, quotas, usage charges and organizational settings. Verify the active plan in your CLI. GhostCAD does not sell AI usage. Copilot reports installation here and checks account access when you run it. OpenCode uses whichever providers you connected to it, which can include paid API keys, and offers free models without a login.

**Plans and API logins.** GhostCAD prefers the plan you signed in with. An API key in your environment is not passed to an agent that has a plan, because the key would be used instead and billed separately. If Claude Code has no plan login, GhostCAD uses its own variables, such as `ANTHROPIC_API_KEY` or the Bedrock and Vertex settings. Codex works with a saved API login (`codex login --with-api-key`). An API login is marked **Pay per use** wherever you pick the agent, and GhostCAD never selects one on its own if another agent is ready. If GhostCAD detects a switch to an API login just before generation, it stops before sending your design. Refresh **Agent settings** to review the login before retrying.

Click the model name in the composer to choose an agent, a **model** and a **thinking level** in one place. The lists come from the installed CLIs, and each agent remembers its own choice. Star the models you use most to keep them together, or search a long list. In the desktop app, ⌘1 to ⌘9 (Ctrl on Windows and Linux) pick from the list. Use **+** to connect another agent. Type any other model name in **Agent settings**. Claude Code lists aliases that follow its latest models.

GhostCAD runs CAD operations locally and keeps shell, filesystem and web tools disabled for the agent. Codex and Claude Code run without your personal configuration, so custom instructions, hooks, plugins and default effort from your coding setup do not apply to parts or use up your plan. Antigravity, Grok Build and OpenCode still read their own global instruction file, such as `~/.gemini/GEMINI.md`. Antigravity and Grok Build also keep each request in their session history.

[Antigravity’s terms](https://antigravity.google/terms) permit a third-party interface that runs the unmodified CLI in headless mode, which is what GhostCAD does. An October 2026 [reply on Google’s developer forum](https://discuss.ai.google.dev/t/can-a-third-party-desktop-app-run-the-official-antigravity-cli-with-the-user-s-own-google-ai-pro-ultra-subscription/190447) said consumer plans do not allow it. Read the current terms before you connect a personal account.

### When a plan runs out

You can change the agent or model before any message. If an agent reaches its usage limit, GhostCAD shows the reset time when the CLI supplies one. If only one model has run out, the picker marks that model and you can try another on the same plan. You can also continue the failed request with another available agent, or copy it into another AI chat. Limit indicators last for the session and clear on a known reset or a successful retry.

Every handoff needs a click. The next agent gets the original request, its recent conversation and the part it started from. Any follow-up you typed while waiting stays in the composer.

### Run several agents at once

Each project remembers its agent, model and thinking level. Send a request, start or open another project, and send one there. Up to four can work at the same time, with the same agent or different ones. **Projects** shows what each is doing, and a message appears when a part is ready elsewhere.

Keep the page open while agents work. Reloading stops active requests. When local storage is available, GhostCAD recovers your draft and any interrupted request separately. Review the prompt and choose **Retry** to send it again from the version it was written for. A request stays listed until you retry or dismiss it, even if you open another version or send something else. Reopening the app never resubmits work on its own.

### Start from a sketch or drawing

With an image-capable Claude Code or Codex model, open **+ → Attach drawing**. Choose a PNG, JPEG, WebP or PDF up to 20 MB. You can also drop a file onto the prompt or paste a screenshot. Choose one PDF page with **Previous** and **Next**, then click the thumbnail to check that the dimensions are readable. Include units and at least one known dimension if the sketch has no scale.

GhostCAD renders the image locally and sends the selected preview to the provider with your prompt and any review calls. The original file stays local. A preview stays attached if the agent asks a question. It clears after a successful build or a reload. Attachments are excluded from saved history and project exports.

### Edit a STEP model

Choose **+ → Import project** or **Projects → Import project or STEP** and open a `.step` or `.stp` file up to 20 MB with 1–12 solid bodies. Each solid starts as imported geometry. GhostCAD preserves its shape and placement. Original sketches, names, constraints, mates and native feature history are unavailable.

Ask the agent to add a boss, drill holes or modify edges. To drill locally, use **Recipe → Component library → Drill a hole**, select the part and set the cylinder center, diameter and length. Each successful edit creates a version. The raw STEP file stays in local storage. The agent gets numeric geometry information including bounding boxes and a sample of detected bores. Only a **GhostCAD project** export includes both the original file and the new feature history.

### Assemble and check parts

Try “Model a 608 bearing and a separate 7.8 mm diameter shaft 30 mm long on its axis. Check for at least 0.1 mm clearance.” Or open **+ → Component library** to add hardware, gears, shafts and blocks locally. In an empty project this creates the first part. In an existing project it adds a separate component.

In **Recipe**, select a component heading to adjust its position or rotation. **Apply changes** rebuilds the assembly. The fit panel reports the shortest gap between each pair, touching surfaces, or the shared volume of interfering parts. Change **Minimum gap** to flag tight fits. The initial 0.2 mm threshold is a display preference, not a recommended engineering clearance. The readings apply to saved positions only. There is no motion solver.

Export the assembled solids together with **Export → STEP** or use the download button beside a component for one positioned solid. An STL of an assembly contains all its meshes, including any overlaps. Check interferences before printing. Library bearings and fasteners are simplified for layout, and spur gears approximate the tooth profile. See [component details](docs/cad.md#assemblies-and-standard-parts).

### Prepare a part for engineering review

Open **Engineering** beside Export on a saved version. This workflow runs locally without an agent call.

- **Drawing** generates a dimensioned A3 SVG, a bore schedule and a full-size DXF of one view. Choose the assembly or one positioned component. On desktop, **Save and open in CAD** sends a STEP file to your default STEP application after you choose where to save it.
- **Checks** screens detected bores, material between holes, edge margins and fit against limits you set. Export the findings as CSV.
- **Bill of materials** lists component references, quantities, catalog codes and modeled volumes. Add material notes and download the CSV before closing the dialog.
- **Simulation** runs an optional static study with Gmsh and scikit-fem. [Set up the local solver and read the modeling limits](docs/engineering.md).

### Review a design with Codex or Claude Code

Select **Review & correct** above the prompt for one request. Try “Make a 76 × 38 × 5 mm plate with two 6.5 mm through holes 52 mm apart along X, centered on the plate. Link the hole spacing.”

GhostCAD builds the candidate locally. It sends the selected agent the draft recipe, measurements and four labeled model views (isometric, top, front and right), or the build error if the draft failed. The agent can accept the part or revise it. Review uses up to two extra calls to that same model. Your provider’s usage limits and any API charges apply. Use an image-capable model. **Stop generation** cancels the remaining work.

GhostCAD rechecks each revision against the original dimension targets. Failed checks keep the previous version active. The chat lists the readings and indicates when only local checks ran on a final revision. The agent chooses which supported dimensions to check, and can miss requirements. Inspect the result before using it. See [measurement limits](docs/cad.md#inspection).

### Edit the steps yourself

When the recipe has named dimensions, **Recipe → Parameters** shows a slider and an exact millimeter input for each. Try **Bore diameter** on the example motor mount. Changing it also resizes the recess, keeping the same radial offset. Choose **Apply changes** to build the new version locally. You can also ask an agent to link dimensions as part of your request.

Open **Recipe** to see how a part is made: a list of named steps, such as a base plate, a rib or a bolt hole. Click a step to see its values and its outline on the part.

- Change a size, position, rotation, pattern or edge finish. **Also change … identical steps** gives the same change to every matching hole.
- Rename a step, turn it off, move it or delete it. A step that is off is left out of the part and stays in the list.
- **Apply changes** rebuilds the part and saves it as a new version. This runs on your computer and uses no AI. The version you started from stays as it was. If a change does not work, GhostCAD says why and keeps your edit.

The next request sends the agent your edited steps and what you changed. Changes that you have not applied are lost when you close GhostCAD.

### Compare two models on the same request

1. Open **Versions** and click **Try another model** on any completed part. You can try this on the example motor mount.
2. Check the original prompt and starting version. Pick an agent, model and thinking level, then click **Run with…**. **Other AI chat** takes you to a prompt preview for manual use.
3. GhostCAD uses the same starting geometry and earlier messages. It omits the first model’s answer and later requests. The alternative is saved as a new version, leaving your draft and usual model in place. If the model asks a question first, your next message answers that model. Choose **Cancel answer** to go back to your usual one.
4. Drag the comparison divider to inspect the two parts or open **Compare properties** in the comparison bar. Review dimensions, surface area and volume, then choose which version to continue from. Both stay in the project.

**Other AI chat** works with a chat service you already have open. Send your request, copy the prepared prompt to that service, then paste its JSON response into GhostCAD. You can review the design data before copying it.

**Local templates** use no AI service. Try “120 × 80 × 8 mm plate with 6 mm holes”, “100 mm diameter flange with 8 bolts and a 32 mm bore”, “vented enclosure”, “motor mount” or “scale to 125%”. A mount also accepts “change the bore to 36 mm”. These are fixed families with limited parameters. Use an agent for free-form requests.

## Example workflow

1. Ask for “A 100 × 60 × 8 mm mounting plate with R6 corners and four 6 mm through holes 10 mm from each edge.”
2. Switch agents. Ask for “Counterbore each hole to 10 mm diameter, 3 mm deep, from the top.”
3. In **Versions**, compare the two solids by dragging the divider. Select either version to branch from it. The later history remains available.
4. Open **Export**. STEP contains the solid, STL contains binary triangles in millimeter coordinates, and PNG captures the viewport. **Exploded video** and **X-ray video** are eight-second looping MP4 files in full HD, in your chosen color. Making one takes about 15 seconds on a fast computer and up to four minutes on one with few cores. A GhostCAD project JSON file contains all versions and their messages. Import it from **Projects**.

If a solid fails validation, the previous revision stays active. For a failed CLI-generated build, **Ask … to fix** sends the failed recipe and diagnostic with your request. This uses another agent turn. For a pasted design, **Prepare a repair prompt** lets you review and copy the same information. The stop button cancels the request in the open project. Each CLI call times out after ten minutes. Stopping cannot undo provider usage already incurred.

| Inspect | Control |
| --- | --- |
| Orbit | Drag or use the arrow keys with the viewport focused |
| Pan | Shift-drag, right-drag or select the hand |
| Zoom | Scroll, pinch or use + and − |
| Fit | Double-click the viewport or press F |
| Standard views | Open the camera menu or click an axis |
| Measure | Select the ruler and pick two visible points |
| Properties | Click the dimensions below the scene |
| Compare revisions | Select **Versions** and **Compare** on another revision |
| Cross-section | Select the slice tool, then an axis and a position |
| Exploded view | Select the explode tool, then drag the slider to move the pieces apart |
| X-ray | Choose **X-ray** in the display style menu |
| Steps | Open **Recipe** for the steps or JSON. During a comparison it marks what changed |
| Full viewport | Use the expand control or hide the chat panel |

An exploded view separates assembly components or the bodies that a single part was joined from, such as a base, an upright and its ribs. A part made of one body, like a plate with holes, has nothing to separate. The exported solid is not affected.

Color and display style are preview settings. Point measurements use the displayed mesh and are approximate. The kernel checks each component for a valid, connected solid. That check does not establish that dimensions match your intent, parts fit together, or a design is ready for manufacturing.

## Storage and privacy

- Projects are stored in the desktop app’s own storage, or in local browser storage scoped to the origin. Export project files for backups, moving between browsers or before clearing site data. The file preview and local server can have separate storage. If storage is blocked, the header shows **Session only**.
- Drafts, interrupted prompts and model preferences stay in local storage. Project exports include completed messages, recipes and the agent and model used for each turn. They exclude unsent text and local preferences. Deleting a project clears its local draft and pending request.
- In the browser version, the Node bridge listens on IPv4 loopback. Keep it private. It runs the selected executable using your local account. It has no multi-user authentication.
- GhostCAD checks CLI status locally. When you submit a request, the chosen CLI receives the request, the selected revision’s geometry and up to eight relevant message pairs. The provider and CLI may retain data according to their settings. Only send designs you are comfortable sharing.
- CAD instructions are data. The app validates operations and builds them in a disposable local Web Worker. It never executes agent-generated JavaScript, Python or shell commands. See [the CAD contract](docs/cad.md).
- The app uses no remote fonts, telemetry or GhostCAD cloud service. Agent CLIs require their own connectivity.

## Build and test

```sh
npm test
npm run build
npm start
```

The production build creates `dist/GhostCAD.html`, a self-contained viewer with templates, manual chat handoff, project import and exports. Open it directly without a server. Run the local Node server for direct CLI integration. The build uses the OpenCascade WASM file installed by npm. It requires no separate CAD installation.

`npm run dev` watches the browser entry point. Restart after changing the worker, example recipes or Node bridge. See [CONTRIBUTING.md](CONTRIBUTING.md) for tests, architecture and provider integration notes.

## Website

Run `npm run build:site` to build the landing page, four STEP examples and the browser demo in `site-dist/`. The demo runs templates and manual edits in a browser. Direct agent access requires the local app. The website uses self-hosted [Geist](site/assets/geist-license.txt) and [Lobe Icons](site/assets/icons-license.txt).

With Playwright Chromium installed, `npm run test:site` rebuilds and tests the site under the GitHub Pages project path. The [Website workflow](.github/workflows/pages.yml) runs these checks and publishes the site when its inputs change on `main`.

## License

GhostCAD source is available under the [MIT license](LICENSE). Dependencies retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.txt).
