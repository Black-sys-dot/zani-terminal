import type { Agent, Workspace } from "../api";
import { el } from "../dom";
import { avatarTone, logoUrl, nameInitials, workspaceLogoUrl } from "../format";
import { setLogoSrc } from "../logo-motion";
import { createEmblem, isMissionUI } from "../emblem";
import { getWorkspaceIconSvg } from "../workspace-icons";

export function fillAvatar(avatar: HTMLElement, agent: Agent): void {
  const letter = (agent.name.trim().charAt(0) || "?").toUpperCase();
  if (isMissionUI()) {
    // Mission Control draws generated emblems instead of uploaded logos.
    avatar.className = "agent-avatar has-emblem";
    avatar.replaceChildren(createEmblem(agent.name, "agent"));
    return;
  }
  avatar.className = `agent-avatar ${avatarTone(agent.name)}`;
  if (!agent.logo_path) {
    avatar.textContent = letter;
    return;
  }
  const image = new Image();
  image.alt = "";
  image.onerror = () => {
    avatar.textContent = letter;
  };
  setLogoSrc(image, logoUrl(agent.id, agent.logo_path));
  avatar.replaceChildren(image);
}

export function createAvatar(agent: Agent): HTMLElement {
  const node = el("span", { class: "agent-avatar" });
  fillAvatar(node, agent);
  return node;
}

function renderWorkspaceBadge(avatar: HTMLElement, iconId: string | undefined, initials: string): void {
  const svg = getWorkspaceIconSvg(iconId || "");
  if (svg) {
    const iconSpan = el("span", { class: "ws-avatar-icon", html: svg });
    avatar.append(iconSpan);
    return;
  }

  if (iconId && iconId !== "default" && iconId !== "▦") {
    avatar.textContent = iconId;
    return;
  }

  avatar.textContent = initials;
}

export function fillWorkspaceAvatar(avatar: HTMLElement, workspace: Workspace): void {
  if (isMissionUI()) {
    for (const cls of Array.from(avatar.classList)) {
      if (cls.startsWith("tone-")) avatar.classList.remove(cls);
    }
    if (!avatar.classList.contains("mini-avatar")) avatar.classList.add("workspace-avatar");
    avatar.classList.add("has-emblem");
    avatar.replaceChildren(createEmblem(workspace.name, "workspace", "", workspace.emblem));
    return;
  }
  avatar.classList.remove("has-emblem");
  const tone = avatarTone(workspace.name);
  const initials = nameInitials(workspace.name);
  if (!avatar.classList.contains("mini-avatar")) {
    avatar.classList.add("workspace-avatar");
  }
  avatar.classList.add(tone);
  for (const cls of Array.from(avatar.classList)) {
    if (cls.startsWith("tone-") && cls !== tone) {
      avatar.classList.remove(cls);
    }
  }
  avatar.replaceChildren();

  if (workspace.logo_path) {
    const image = new Image();
    image.alt = "";
    image.className = "workspace-avatar-img";
    image.onerror = () => {
      avatar.replaceChildren();
      renderWorkspaceBadge(avatar, workspace.icon, initials);
    };
    setLogoSrc(image, workspaceLogoUrl(workspace.id, workspace.logo_path));
    avatar.append(image);
    return;
  }

  renderWorkspaceBadge(avatar, workspace.icon, initials);
}

export function createWorkspaceAvatar(workspace: Workspace): HTMLElement {
  const node = el("span", { class: "workspace-avatar" });
  fillWorkspaceAvatar(node, workspace);
  return node;
}

export function createMiniAvatar(workspace: Workspace): HTMLElement {
  const node = el("span", { class: "mini-avatar" });
  fillWorkspaceAvatar(node, workspace);
  return node;
}
