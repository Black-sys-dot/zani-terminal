# UI themes: roadmap and ideas

A **UI theme** changes Zani's whole layout and feel, not just its colours. It is
picked in **Settings → Themes**. Colour palettes (Warm Obsidian, Tokyo Night…),
dark/light, density and terminal font size still apply on top of every UI
theme.

Terminals, sessions, agents and workspaces are shared by every theme, so a theme
only changes how they are presented. Adding one should never touch paste,
session handling or the backend.

## Status

| Theme | Status | Idea |
|---|---|---|
| **Classic** | Shipped | The original Discord-style layout: workspace rail, channel drawer, terminal grid. Kept as-is. |
| **Mission Control** | Shipped (first version) | Every agent is a live card on a board; click one to open its terminal full-size. |
| **Frequency** | Shipped (first version, v2) | A radio receiver: one terminal in the speaker, every other agent a station on the dial. |
| **Swarm** (Theme 4) | First version, v2 only | Many agents, one codebase, live: a master plans and assigns, children build at once over the `zani` MCP server, shown as a split code editor with live cursors. |
| **Zani Companion** | Parked | Built around the Zani character art. The café direction was dropped. |
| **Retro OS** | Parked for later | 90s desktop with draggable agent windows. |

## How to add a theme

1. Add its id to `UIThemeId` and an entry to `UI_THEMES` in `web/src/themes.ts`
   (name, tagline, preview).
2. Scope its CSS under `html[data-ui="<id>"]` so it cannot leak into other
   themes.
3. If it needs its own view (like the Mission Control board), mount it from
   `app.ts` and show or hide it based on `prefs.uiTheme`. Reuse the existing
   workspace runtimes and `SessionTerminal`s rather than creating new sessions.

## Ideas

### Mission Control (shipped)
- A board of cards, one per agent pane across all workspaces, grouped by
  workspace.
- Each card shows the agent avatar and name, a status (working, idle, not
  started, exited, disconnected), the last meaningful line it printed, and how
  long ago it last did something.
- Click a card to open that terminal full-size; **Board** (or Ctrl+Shift+B)
  returns to the overview. Opening a workspace from anywhere (tabs, palette,
  Ctrl+Tab, Alt+1–9, a new workspace) leaves the board.
- A top command bar replaces the rail and drawer: workspace tabs (mouse wheel
  scrolls them), live counters, new workspace, palette, settings.
- Filter All / Running / Working, plus a search box (press `/`) over agent,
  workspace and folder names.
- "New output" badge on cards (and a dot on workspace tabs) when an agent
  printed something since you last had its terminal on screen and has gone
  quiet.
- Restart / Stop on each running card (on hover), Start on stopped ones,
  Start all / Stop all per workspace.
- Workspaces with nothing running collapse to compact rows.
- Control-room look: generated "mission patch" emblems (emblem.ts) instead of
  uploaded GIF/image logos everywhere in this theme (board, dialogs, pane
  headers). Workspaces have their own emblem picker (12 colours, 37 symbols,
  "Auto" = from the name, which recognises words like music / video / git /
  discord); stored as `emblem` ("symbol:colour") next to Classic's `icon`, so
  neither theme overwrites the other. Agents get emblems automatically.
  Uploaded logos and preset icons are kept and come back in Classic.
  Custom Zani brand mark (hexagon Z with orbit) in the palette's accent. Also call signs like `CLD-03`,
  instrument-style counters, dot-grid board, corner-bracket cards.
- "Needs you" lane: agents showing an approval / y-n prompt (detected from
  the last lines on screen while the agent is quiet) and agents that finished
  while you were not watching.
- Desktop notifications (bell in the top bar) when an agent needs you or
  finishes while Zani is in the background.
- Activity sparkline (last 2 minutes of output) and uptime on each card.
- Agent dock: with a terminal open, a left column lists every live agent
  with a status light, to hop between them without going back to the board.

Possible follow-ups: cost and
token counters per card, drag cards to reorder, replaying a session's earlier
output when the board first connects to it (the backend does not keep it
today).

### Frequency (shipped, v2)
- The screen is a receiver. The tuned agent fills the speaker; the others are stations on a dial, grouped into bands (workspaces).
- Left and right, or Ctrl+Shift+← / →, move the needle. Click a station to tune it. A station that needs you pulses.
- The wire under the speaker scrolls the last line from every station you are not hearing. Click a line to tune there.
- Colour palettes still paint the terminal. The receiver is type, lamps and a scale: no illustration.
- The speaker is glass, started or not. Behind it, faint palette carriers sit almost flat in silence and jump with laptop playback (speaker monitor, not the microphone). One parent wave sits on the dial. As the song gets more intense *relative to its own last ~40 s* (a decayed histogram of its real loudness in dB, so no per-song tuning; a flat, constantly loud track falls back to an absolute scale instead of amplifying noise) up to four child waves peel off the parent one by one, each riding its own slice of the spectrum in a palette colour, and glide back into it as the song calms. Each child can in turn throw off up to two fainter waves of its own at bigger moments (a small family tree). Between moments the stage is kept alive by faint phase-lagged echo strands behind the parent. There is deliberately no grid, particles or glow: every mark on the receiver either carries information (status lamps, activity bars, the dial position) or is gone. Short bright flashes mark real events: a comet races along a wave the moment it splits off (children launch one after another), a bass hit sends two thin energy pulses running outward along the parent from its strongest swing, and a song peak makes the parent flare in colour. Flashes are neon (additive) on dark palettes and deep ink on light ones, and the carriers are strengthened on light pages so they read there too (all skipped under reduced motion). The Settings slider ("Wave splitting") is the sensitivity: lower splits sooner and more, 100% keeps a single wave. Everything is deliberately quiet: thin strokes, low alpha, no glow or blend modes, so terminal text stays in front.
- Tuning is an event: the MHz digits spin to the new frequency, the callsign decodes letter by letter, the main wave breaks into static and settles, and the speaker fades in (all skipped under reduced motion).
- **Scan** (button, Ctrl+Shift+S, palette): jumps to the next station that needs you, else one that finished while you were away, else says so in the LCD.
- **Incoming**: when a station starts waiting for you, a red "CALLING" pill appears in the LCD (click to tune; `+N` when several), the logo mark turns red, and the waves throw red rings and flare, even in silence.
- The face is built from real radio and music-gear parts that each show something true. The **tuning scale** is printed 88–108 MHz with a needle on the tuned station's actual frequency; it sweeps along the scale with the digits when you change station. The **loudness gauge** is a flat needle gauge in the UI's own colours, driven by the music playing on the laptop (averaged power with needle ballistics; 0 VU is the song's own recent average plus 3 dB, so it uses its full range at any player volume and the red zone means a louder-than-usual passage). Statuses use radio words: On air, Calling you, Standing by, Warming up, Signed off, No carrier.
- The logo mark is the theme's own motif: a tapered parent wave and its child in a lens.
- Zen mode hides the dial and the wire. The carriers stay visible whenever Frequency is the layout.

### Swarm (Theme 4, v2)

Reference for the feel: the "31 AI agents. One website. Live." reel. Unlike the
other themes, Swarm adds backend behaviour, in `core/swarm/`:

- **Hub** (`hub.py`): one live run per workspace. Members (one per pane: the
  master is `LEAD`, children get call signs like `CLD-1`, `CDX-2`), the task
  board, rounds, decisions, notes, messages and an activity feed. A run writes
  `<project>/.zani/swarm/discussion.md` (shared memory every agent reads; the
  folder has its own `.gitignore`), `runs/<run>.jsonl` (replay log) and
  `archive/` (earlier discussions).
- **MCP server** (`mcp_server.py`): the `zani` server, mounted on the backend at
  `/swarm-mcp/<token>/mcp`. The token identifies the agent, so tools never ask
  who is calling. Its server instructions explain the environment (several
  agents, one codebase, a human watching, rounds, the master). Tools for
  everyone: `situation`, `open`, `edit`, `write`, `run`, `note`, `post`,
  `check_file`, `focus`, `done`, `activity`. Master only: `plan`, `assign`,
  `reassign`, `broadcast`, `overview`, `round_done`, `finish`. Every reply ends
  with what changed since the agent's last call. Tasks must have `why`,
  `done_when` and owned files; one owner per file per round. The master cannot
  edit code through the swarm while it has children.
- **Launch** (`launch.py`): when a pane of a workspace with a live run starts,
  Claude Code gets `--mcp-config` (inline, nothing written to its settings),
  every zani tool except `run` pre-allowed, a system-prompt brief and the
  kickoff as its initial prompt. Codex gets `-c mcp_servers.zani.url=…` and the
  kickoff prompt. Antigravity (`agy`) only reads MCP servers from its user-wide
  `~/.gemini/config/mcp_config.json`, so launching one adds a `zani-swarm`
  entry there (other entries are kept; the entry's `description` says it is
  only for Zani Swarm mode, not Antigravity's own swarm feature). The entry
  starts `bridge.py` (packaged: `zani-backend --swarm-bridge`), a stdio bridge
  that forwards to the agent's own endpoint from `ZANI_SWARM_MCP_URL`, which
  only Zani-launched agents have; anywhere else it offers no tools. Antigravity
  also gets `--settings` pre-allowing the swarm tools except `run`, and `-i`
  with the kickoff. Grok (also installed as `cursor-agent`; detected by the
  binary living under `~/.grok`) gets the same bridge as a marked
  `# >>> zani-swarm` block at the end of `~/.grok/config.toml` (only that block
  is ever rewritten), plus `--rules` with the brief, `--allow
  MCPTool(zani-swarm__…)` for every tool except `run`, and the kickoff as its
  initial prompt. Command Code (`cmd`) gets the same bridge in
  `~/.commandcode/mcp.json` (it starts MCP servers with the agent's full
  environment) and the kickoff as its initial message; it has no per-launch
  allow flag, so each swarm tool asks once ("allow always" sticks). Other CLIs
  join unlinked: their kickoff is typed in, and
  they follow `discussion.md`.
- **Delivery** (`delivery.py`): types short `[zani] …` nudges (new task, message,
  new round) into an agent's terminal only when it has been quiet for 4 s and
  its screen is not showing a question (trust dialogs, approvals: detected with
  spaces removed, because Claude Code draws spaces as cursor moves).
- **Watcher** (`watcher.py`): watches the project folder, so edits made with an
  agent's own tools still move its cursor and are credited (owner of the file
  this round, else whoever last focused it).

UI (`web/src/components/swarm.ts`): workspace tabs and the reel headline on top;
when no run is live, a launch card (pick the master, the mission, an optional
check command such as `npm run build`; launching restarts the panes so they
join). While live: project tree with agent dots and owners, split editor tiles
(1, 2, 3, 4, 6 or 8; one per file being worked on, newest kept in place) with
each agent's cursor at its line, typing reveal and wireframe boxes on changed
lines, team cards (click to open that agent's terminal), Board / Talk / Feed,
a status pill (agents, round, tasks, edits, building / checking / fixing /
done), Terminals toggle (Ctrl+Shift+B), Showtime (3D tilt, panels hidden) and
End run.

Not done yet: links for other CLIs (for example Cursor's own `cursor-agent`), per-round git checkpoints, recording Showtime to
video, and more than 8 panes per workspace.

### Zani Companion (parked)
- The art in `assets/` (`zani_soul_hero`, `zani_backdrop`, `zani_frame`,
  `zani_act`, `zani_threshold`…) becomes the backdrop and pane frames.
- Zani reacts to what the agents are doing: working, all done, something
  failed.
- Could reuse Mission Control's board inside the Companion look.
- Watch performance: keep the backdrop static, or animate it only while the
  window is focused (see the logo pause in `web/src/logo-motion.ts`).

### Retro OS (parked: maybe next time)
- 90s desktop: each agent runs in a draggable, resizable window with a title
  bar (minimise, maximise, close), a taskbar along the bottom with a "Start"
  menu (new workspace, agents, settings), and desktop icons for workspaces.
- Pixel or bitmap fonts for the chrome, normal monospace inside terminals.
- Optional boot screen on launch, optional CRT scanlines.
- Watch performance: CRT/scanline effects and animated backgrounds made the
  GPU process expensive before (see the GIF CPU issue). Make them static, or
  render them once, or pause them while unfocused.
- Fits naturally with the Phosphor Matrix and Tactile Hardware palettes.

### Other ideas noted along the way
- **Command Deck**: keyboard-first, no sidebars, workspaces as slim tabs,
  terminals edge to edge, a thin status line, command palette as the main
  navigation (tmux or i3 feel).
