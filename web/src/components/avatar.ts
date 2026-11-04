import type { Agent } from "../api";
import { el } from "../dom";
import { avatarTone, logoUrl } from "../format";

export function fillAvatar(avatar: HTMLElement, agent: Agent): void {
  const letter = (agent.name.trim().charAt(0) || "?").toUpperCase();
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
  image.src = logoUrl(agent.id);
  avatar.replaceChildren(image);
}

export function createAvatar(agent: Agent): HTMLElement {
  const node = el("span", { class: "agent-avatar" });
  fillAvatar(node, agent);
  return node;
}
