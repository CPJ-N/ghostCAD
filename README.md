# GhostCAD

Design a mechanical part in a conversation. Ask one agent for a first pass, switch to another for a revision, then inspect the result in 3D and export a STEP solid or an STL mesh. GhostCAD is an open-source local app with no GhostCAD account, token store or paid plan.

The workflow is inspired by [T3 Code](https://github.com/pingdotgg/t3code). The agent specifies the geometry. GhostCAD builds and checks it with [Replicad](https://replicad.xyz/) and OpenCascade. The viewport is for inspection. All changes to the part start in chat.

![The example motor mount rendered by GhostCAD, with support ribs, recessed slots and a central bore](docs/motor-mount.png)

## Run locally

Use Node.js 22.13 or newer and npm. The CLI bridge targets macOS and Linux. On Windows, use WSL with Node and the agent CLIs installed in the same environment.

```sh
npm ci
npm run dev
```

Open [127.0.0.1:3210](http://127.0.0.1:3210). Use `PORT=3211 npm run dev` to choose another port. Keep using the same browser and address to see saved projects.

The first project is a worked example with two prebuilt revisions. No AI request is sent on launch. Start a **New project** or continue from any version.

### Choose an agent

Install only the CLIs you want. Use the vendor’s sign-in flow in your terminal. Open **Agent settings** in the Chat header and select **Refresh**. Choose the agent for your next request in the composer.

| Agent | Install | Sign in |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/auth/) | `npm install -g @openai/codex` | `codex login` with ChatGPT |
| [Claude Code](https://code.claude.com/docs/en/cli-reference) | `npm install -g @anthropic-ai/claude-code` | `claude auth login` with your Claude account |
| [GitHub Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) | `npm install -g @github/copilot` | `copilot login` |

Use current CLI releases. The CLI must be on the server’s PATH. Each provider controls access, quotas, usage charges and organizational settings. Verify the active plan in your CLI. GhostCAD does not sell AI usage. Codex and Claude Code must report a subscription-style login. Copilot reports installation here and checks account access when you run it.

Set a **Model** and **Effort** for Codex or Claude Code in **Agent settings**. Leave them empty for the CLI’s default. GhostCAD runs both CLIs without your personal configuration, so custom instructions, hooks, plugins and default effort from your coding setup do not apply to parts or use up your plan.

### Run several agents at once

Each project has its own agent. Send a request, start or open another project, and send one there. Up to four can work at the same time, with the same agent or different ones. **Projects** shows what each is doing, and a message appears when a part is ready elsewhere. Drafts stay with their project. Keep the page open while agents work, because reloading it stops them.

**Other AI chat** works with a chat service you already have open. Send your request, copy the prepared prompt to that service, then paste its JSON response into GhostCAD. You can review the design data before copying it.

**Local templates** use no AI service. Try “120 × 80 × 8 mm plate with 6 mm holes”, “100 mm diameter flange with 8 bolts and a 32 mm bore”, “vented enclosure”, “motor mount” or “scale to 125%”. A mount also accepts “change the bore to 36 mm”. These are fixed families with limited parameters. Use an agent for free-form requests.

## Example workflow

1. Ask for “A 100 × 60 × 8 mm mounting plate with R6 corners and four 6 mm through holes 10 mm from each edge.”
2. Switch agents. Ask for “Counterbore each hole to 10 mm diameter, 3 mm deep, from the top.”
3. In **Versions**, compare the two solids by dragging the divider. Select either version to branch from it. The later history remains available.
4. Open **Export**. STEP contains the solid, STL contains binary triangles in millimeter coordinates, and PNG captures the viewport. A GhostCAD project JSON file contains all versions and their messages. Import it from **Projects**.

If a solid fails validation, the previous revision stays active. For a failed CLI-generated build, **Ask … to fix** sends the failed recipe and diagnostic with your request. This uses another agent turn. The stop button cancels the request in the open project. A request also ends after ten minutes. It cannot undo provider usage already incurred.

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
| CAD operations | Open **Recipe** for the steps or JSON. During a comparison it marks what changed |
| Full viewport | Use the expand control or hide the chat panel |

Color and display style are preview settings. Point measurements use the displayed mesh and are approximate. The kernel checks for a valid, connected solid. That check does not establish that dimensions match your intent, parts fit together, or a design is ready for manufacturing.

## Storage and privacy

- Projects are stored in local browser storage, scoped to the origin. Export project files for backups, moving between browsers or before clearing site data. The file preview and local server can have separate storage. If storage is blocked, the header shows **Session only**.
- The Node bridge listens on IPv4 loopback. Keep it private. It runs the selected executable using your local account. It has no multi-user authentication.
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

## License

GhostCAD source is available under the [MIT license](LICENSE). Dependencies retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.txt).
