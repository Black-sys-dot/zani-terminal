import type { Agent, Workspace } from "../api";
import { el } from "../dom";
import { icons } from "../icons";

/**
 * New / edit workspace for the Swarm theme, in the Toybox look.
 * Create: name, folder and which agents join. Edit: name and folder, plus delete.
 * (Agents, the master and models of an existing workspace are edited on the swarm's start screen.)
 */

export type SwarmWorkspaceSave = { name: string; cwd: string; agentIds: string[] };

export type SwarmWorkspaceOptions = {
  mode: "create" | "edit";
  workspace?: Workspace;
  agents: Agent[];
  defaultName: string;
  defaultCwd: string;
  maxAgents: number;
  /** A run is live: the folder cannot change under the agents. */
  live?: boolean;
  pickCwd: (current: string) => Promise<string | null>;
  /** Resolve to an error message, or null when saved. */
  onSave: (value: SwarmWorkspaceSave) => Promise<string | null>;
  onDelete?: () => Promise<string | null>;
};

const STICKER = ["#ffc928", "#ff5a36", "#5ec8ff", "#2fd38f", "#ff74c4", "#9a7bff", "#ff9f1c", "#2f5bff", "#7ddf3a", "#ff4f7b"];

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export class SwarmWorkspaceDialog {
  private scrim: HTMLElement | null = null;
  private cleanup: (() => void) | null = null;

  open(opts: SwarmWorkspaceOptions): void {
    this.close();
    const create = opts.mode === "create";
    const picked: string[] = [];
    if (create) {
      // Start with a Claude master and one more agent, the usual pair.
      const first = opts.agents.find((a) => /claude/i.test(`${a.name} ${a.command}`)) ?? opts.agents[0];
      if (first) picked.push(first.id);
      const second = opts.agents.find((a) => a.id !== first?.id);
      if (second) picked.push(second.id);
    }

    const nameInput = el("input", {
      class: "tb-field-input",
      attrs: { type: "text", value: opts.workspace?.name ?? opts.defaultName, maxlength: "80", spellcheck: "false" },
    }) as HTMLInputElement;
    const cwdInput = el("input", {
      class: "tb-field-input is-mono",
      attrs: { type: "text", value: opts.workspace?.cwd ?? opts.defaultCwd, spellcheck: "false" },
    }) as HTMLInputElement;
    cwdInput.disabled = Boolean(opts.live);
    const pickBtn = el("button", { class: "tb-btn", attrs: { type: "button" }, html: `${icons.folder}<span>Pick</span>` });
    pickBtn.toggleAttribute("disabled", Boolean(opts.live));
    pickBtn.addEventListener("click", async () => {
      const chosen = await opts.pickCwd(cwdInput.value.trim());
      if (chosen) cwdInput.value = chosen;
    });

    const errorEl = el("p", { class: "tb-modal-error", attrs: { hidden: true } });
    const countEl = el("span", { class: "tb-count" });
    const agentsEl = el("div", { class: "tb-agent-pick" });
    const drawAgents = () => {
      agentsEl.replaceChildren(
        ...opts.agents.map((agent, i) => {
          const on = picked.includes(agent.id);
          const button = el("button", {
            class: `tb-agent-sticker${on ? " is-on" : ""}`,
            attrs: { type: "button", "aria-pressed": String(on) },
            html: `<span class="tb-ava" style="--c:${STICKER[i % STICKER.length]}"></span><span>${esc(agent.name)}</span>${
              on ? `<i>${picked.indexOf(agent.id) === 0 ? "master" : "✓"}</i>` : ""
            }`,
          });
          button.addEventListener("click", () => {
            const at = picked.indexOf(agent.id);
            if (at >= 0) picked.splice(at, 1);
            else if (picked.length < opts.maxAgents) picked.push(agent.id);
            drawAgents();
          });
          return button;
        }),
      );
      countEl.textContent = `${picked.length} / ${opts.maxAgents}`;
    };

    const saveBtn = el("button", { class: "tb-btn is-primary", attrs: { type: "submit" }, text: create ? "Create workspace" : "Save" });
    const cancelBtn = el("button", { class: "tb-btn", attrs: { type: "button" }, text: "Cancel" });
    cancelBtn.addEventListener("click", () => this.close());

    let deleteArmed = false;
    let deleteTimer = 0;
    const deleteBtn =
      !create && opts.onDelete
        ? el("button", { class: "tb-btn is-danger", attrs: { type: "button" }, html: `${icons.trash}<span>Delete workspace</span>` })
        : null;
    deleteBtn?.addEventListener("click", async () => {
      if (!deleteArmed) {
        deleteArmed = true;
        deleteBtn.classList.add("is-armed");
        deleteBtn.querySelector("span")!.textContent = "Click again to delete";
        deleteTimer = window.setTimeout(() => {
          deleteArmed = false;
          deleteBtn.classList.remove("is-armed");
          deleteBtn.querySelector("span")!.textContent = "Delete workspace";
        }, 3500);
        return;
      }
      window.clearTimeout(deleteTimer);
      const error = await opts.onDelete!();
      if (error) show(error);
      else this.close();
    });

    const show = (message: string) => {
      errorEl.textContent = message;
      errorEl.hidden = false;
    };

    const form = el("form", {
      class: "tb-modal",
      attrs: { role: "dialog", "aria-modal": "true", "aria-label": create ? "New workspace" : "Edit workspace" },
      children: [
        el("header", {
          class: "tb-modal-head",
          children: [
            el("h2", { text: create ? "New swarm workspace" : "Edit workspace" }),
            el("p", {
              text: create
                ? "A folder plus the agents that build in it together."
                : "Agents, the master and models are changed on the start screen, by clicking an agent.",
            }),
          ],
        }),
        el("label", { class: "tb-field", children: [el("span", { text: "Name" }), nameInput] }),
        el("div", {
          class: "tb-field",
          children: [
            el("span", { text: opts.live ? "Folder (locked while a run is live)" : "Folder" }),
            el("div", { class: "tb-field-row", children: [cwdInput, pickBtn] }),
          ],
        }),
        create
          ? el("div", {
              class: "tb-field",
              children: [el("span", { class: "tb-field-label", children: [el("span", { text: "Agents (first pick is the master)" }), countEl] }), agentsEl],
            })
          : null,
        errorEl,
        el("footer", { class: "tb-modal-foot", children: [deleteBtn, el("span", { class: "tb-spacer" }), cancelBtn, saveBtn] }),
      ],
    }) as HTMLFormElement;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      errorEl.hidden = true;
      const name = nameInput.value.trim();
      const cwd = cwdInput.value.trim();
      if (!name) return show("Give the workspace a name.");
      if (!cwd) return show("Pick the folder the agents work in.");
      if (create && picked.length === 0) return show("Pick at least one agent.");
      saveBtn.toggleAttribute("disabled", true);
      const error = await opts.onSave({ name, cwd, agentIds: [...picked] });
      saveBtn.toggleAttribute("disabled", false);
      if (error) show(error);
      else this.close();
    });

    if (create) drawAgents();
    const scrim = el("div", { class: "tb-modal-scrim", children: [form] });
    scrim.addEventListener("pointerdown", (event) => {
      if (event.target === scrim) this.close();
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") this.close();
    };
    document.addEventListener("keydown", onKey);
    this.cleanup = () => {
      document.removeEventListener("keydown", onKey);
      window.clearTimeout(deleteTimer);
    };
    document.body.append(scrim);
    this.scrim = scrim;
    requestAnimationFrame(() => nameInput.select());
  }

  close(): void {
    this.cleanup?.();
    this.cleanup = null;
    this.scrim?.remove();
    this.scrim = null;
  }
}
