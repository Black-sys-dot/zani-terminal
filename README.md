# ⚡ Zani Terminal

**A coding agent that lives in your terminal, and a desktop app for running many agents side by side.**

![Python](https://img.shields.io/badge/Python-3.12%2B-blue)
![Models](https://img.shields.io/badge/Models-OpenRouter-purple)
![Tools](https://img.shields.io/badge/Tools-MCP-orange)
![Interface](https://img.shields.io/badge/Interface-Terminal-black)

You give Zani a task. It finds the code, edits it, runs it, reads the errors and tries again.

The agent loop, the tool servers and the memory system are written from scratch in Python, without an agent framework.

This repo has two parts:

| Part | What it is | Start it with |
|---|---|---|
| **Zani agent** | The AI coding agent, with its own terminal UI | `zani tui` |
| **Zani platform** | A web and desktop app that runs agent CLIs (Zani, Claude Code, Codex and others) in one window | `zani web` |

---

## 🧠 How the agent works

```
You type a task
      ↓
Is the history too big?  ── yes ──→  compact it
      ↓
Send the history and the tool list to the model
      ↓
Did the model ask for a tool?
      ├── yes ──→  run it, add the result to the history, go again
      └── no  ──→  show the answer, save the chat
```

The model decides what to do, Zani runs the tool, and the result goes back to the model. A turn stops after 6 rounds, so the agent cannot run forever.

The loop is `orchestration_loop` in [`core/mcp_orchestrator.py`](core/mcp_orchestrator.py).

### Tools

Tools run as separate [MCP](https://modelcontextprotocol.io) servers, so a new tool does not change the loop.

| Server | Tools |
|---|---|
| **Filesystem** | `read_file`, `write_file`, `list_directory`, `zani_global_search` |
| **Bash** | `run_bash_command` |
| **LSP** (optional) | Code intelligence such as references and diagnostics, from the project's language server |

The LSP server starts only when both `mcp-language-server` and a language server for the project are installed. Without them, Zani carries on with file search and bash.

### Memory

Long sessions outgrow a model's context window. When the history passes a set size, Zani keeps the last 3 turns exactly as they were and replaces everything older with three short sections:

1. **A summary** of the conversation so far.
2. **A list of the tool calls** already made, without their outputs.
3. **A digest** of what those outputs showed.

Before the model summarizes anything, plain code shrinks the big outputs. A source file becomes its imports and definitions, a long log keeps its start, end and error lines, and search results keep only their locations.

Each section has a hard size limit, so the compacted part stays small however long the session runs. If a summary call fails, Zani falls back to cutting the text down.

See [`core/context_distiller.py`](core/context_distiller.py) and [`core/context_summarizer.py`](core/context_summarizer.py).

### Also in the agent

- **Saved chats** for each project, which you can reopen with `/resume`
- **Model switching** with `/model`
- **Text and speech** replies with `/TaS`, on models that support audio
- **Token tracking** per project, kept between sessions

---

## 📦 Install

You need:

- Docker, running, and usable without `sudo`
- An [OpenRouter](https://openrouter.ai) API key

```bash
git clone https://github.com/Black-sys-dot/zani-terminal.git
cd zani-terminal
mkdir -p ~/.local/bin
ln -sf "$PWD/zani" ~/.local/bin/zani
cp .env.example .env
```

Put your key in `.env`:

```env
OPENROUTER_KEY="your_key_here"
```

Then start Zani from any project folder:

```bash
cd /path/to/your/project
zani tui
```

The first run builds the Docker image, which takes a few minutes. The container gets your current folder as `/workspace`.

To use a different key for one project, put it in that project's `.zani.env`. Zani creates this file on the first run. Never commit `.env` or `.zani.env`.

### Without Docker

```bash
python3 -m venv .venv
.venv/bin/pip install -e .
```

Then, from your project folder:

```bash
ZANI_HOST_TUI=1 /path/to/zani-terminal/.venv/bin/python /path/to/zani-terminal/zani.py tui
```

The agent's shell commands then run directly on your machine, so Docker is the safer choice.

---

## 💬 Commands

| Command | What it does |
|---|---|
| `zani tui` | Start the agent |
| `zani tui --zani` | Start the agent with the full Zani character look and extra rules for secret files |
| `zani web` | Start the platform at `http://127.0.0.1:8787` |
| `zani harness list` | Show which agent CLIs are installed |
| `zani build` | Rebuild the Docker image |
| `zani help` | Show help |

`zani web` and `zani harness` run outside Docker and need the setup in [The platform](#the-platform).

Inside the agent:

| Command | What it does |
|---|---|
| `/model` | Switch the model |
| `/TaS` | Turn on text and speech |
| `/new` | Start a new chat |
| `/resume` | Open a saved chat |
| `/clear` | Clear the screen and keep the agent's history |
| `/allow-env` | Let the agent read `.env` for this session (`--zani` only) |
| `/exit` | Quit |

The default model is set in [`config/settings.yaml`](config/settings.yaml).

---

## The platform

The platform runs agent CLIs in real terminals inside one window, grouped into workspaces. It finds the CLIs you already have and does not install any.

- **Backend:** FastAPI, with terminals streamed over WebSockets
- **Frontend:** TypeScript and xterm.js
- **Desktop app:** Electron
- **UI themes:** Classic, Mission Control and Frequency

To run it from source:

```bash
python3 -m venv .venv
.venv/bin/pip install -e '.[web]'
cd web && npm install && npm run build && cd ..
./zani web --open
```

**In progress:** a swarm mode, where one master agent plans the work and hands tasks to several others, is on the [`theme-4-swarm`](https://github.com/Black-sys-dot/zani-terminal/tree/theme-4-swarm) branch.

---

## 🗂️ Project structure

```
zani-terminal/
├── zani                        launcher script
├── zani.py                     entry point and commands
├── config/                     default model and the list of agent CLIs
├── core/
│   ├── mcp_orchestrator.py     the agent loop, tool routing, compaction
│   ├── zani_brain.py           calls to the model
│   ├── context_distiller.py    shrinks old tool outputs
│   ├── context_summarizer.py   writes the summaries
│   ├── harness_secrets.py      rules for secret files
│   ├── conversation_store.py   saved chats
│   ├── tui.py, base_tui.py     the terminal UI
│   ├── servers/                filesystem and bash tool servers
│   ├── platform/               workspaces and agents
│   └── web/                    platform backend
├── web/                        platform frontend
└── app/                        desktop app
```

Zani keeps its data for each project, such as chats and token totals, in that project's `.zani/` folder.

---

## 🔒 Safety

- The file tools are meant to stay inside the project folder.
- The file tools refuse `.zani.env`. They also refuse `.env`, unless you allow it with `/allow-env`.
- With `--zani`, `git add .` is blocked, and so are commits with secret files staged.
- In Docker, the agent can reach your project folder and Zani's own files (including its `.env`), not the rest of your disk.

**Zani does not ask before it edits a file or runs a command.** Shell commands do not go through the file rules, so a command can still read `.env`, API key included. Use Docker, and keep your work in git so you can undo changes.

---

## ⚠️ Known limits

- **Use OpenRouter.** The direct Google provider is currently broken.
- Compaction starts at about 500,000 tokens. That is more than some models can hold, including the default one.
- Token counts for the history are estimates, at about 4 characters per token.
- CI checks that the package installs and imports. There is no full test suite yet.

---

## 🛣️ Next

- Ask before risky commands
- Set the compaction limit from each model's context size
- Fix the Google provider
- Add tests for the loop and compaction

---

## 🎥 Demos

These were recorded with the first version of Zani, so the interface has changed since. That version is on the [`legacy`](https://github.com/Black-sys-dot/zani-terminal/tree/legacy) branch.

- [Demo](https://www.linkedin.com/posts/sarvam-tarapure-a34b8a353_buildinpublic-agenticai-python-ugcPost-7431737801387245568-V33T)
- [Raw debug session](https://drive.google.com/file/d/18o-wj8U9rcwwT60F5jvvScAg1ku9-MDE/view?usp=sharing)

---

## 👤 Author

Built by **Sarvam Tarapure** ([@Black-sys-dot](https://github.com/Black-sys-dot)).

Personal project. Use freely for learning and experimentation.
