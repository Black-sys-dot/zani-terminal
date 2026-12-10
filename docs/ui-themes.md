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
| **Zani Companion** | Next | Built around the Zani character art. |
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

### Zani Companion (next)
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
