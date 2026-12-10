import { el } from "../dom";
import { messageOf } from "../format";

export type FieldSpec = {
  name: string;
  label: string;
  placeholder?: string;
  required?: boolean;
  type?: string;
  autocomplete?: string;
  spellcheck?: boolean;
  datalist?: string[];
};

export type FormDialogOptions = {
  title: string;
  description?: string;
  submitLabel: string;
  danger?: boolean;
  fields?: FieldSpec[];
};

export type DialogValues = Record<string, string>;

let counter = 0;

export class FormDialog {
  private readonly dialog: HTMLDialogElement;
  private readonly form: HTMLFormElement;
  private readonly titleEl: HTMLElement;
  private readonly descEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly inputs = new Map<string, HTMLInputElement>();
  private readonly lists = new Map<string, HTMLDataListElement>();
  private handler: ((values: DialogValues) => Promise<boolean>) | null = null;
  private opener: HTMLElement | null = null;
  private lastResult: DialogValues | null = null;

  constructor(options: FormDialogOptions) {
    counter += 1;
    const titleId = `dlg-title-${counter}`;

    this.titleEl = el("h3", { text: options.title, attrs: { id: titleId } });
    this.descEl = el("p", { text: options.description ?? "" });
    this.descEl.hidden = !options.description;
    this.errorEl = el("p", { class: "dialog-error", attrs: { role: "alert" } });
    this.submitBtn = el("button", {
      class: options.danger ? "btn btn-danger" : "btn btn-primary",
      text: options.submitLabel,
      attrs: { type: "submit" },
    });
    const cancelBtn = el("button", {
      class: "btn btn-ghost",
      text: "Cancel",
      attrs: { type: "button" },
    });

    this.form = el("form", { class: "dialog-form" });
    this.form.append(
      el("header", { class: "dialog-head", children: [this.titleEl, this.descEl] }),
    );
    for (const field of options.fields ?? []) this.addField(field);
    this.form.append(
      this.errorEl,
      el("div", { class: "dialog-actions", children: [cancelBtn, this.submitBtn] }),
    );

    this.dialog = el("dialog", {
      class: "dialog",
      attrs: { "aria-labelledby": titleId },
      children: [this.form],
    });

    cancelBtn.addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("close", () => {
      this.opener?.focus({ preventScroll: true });
      this.opener = null;
    });
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      const values = this.read();
      if (!this.handler) {
        this.lastResult = values;
        this.dialog.close();
        return;
      }
      this.submitBtn.disabled = true;
      this.handler(values)
        .then((shouldClose) => {
          if (shouldClose) {
            this.lastResult = values;
            this.dialog.close();
          }
        })
        .catch((err: unknown) => this.setError(messageOf(err)))
        .finally(() => {
          this.submitBtn.disabled = false;
        });
    });
  }

  get element(): HTMLDialogElement {
    return this.dialog;
  }

  onSubmit(handler: (values: DialogValues) => Promise<boolean>): void {
    this.handler = handler;
  }

  setCopy(title: string, description: string, submitLabel?: string): void {
    this.titleEl.textContent = title;
    this.descEl.textContent = description;
    this.descEl.hidden = !description;
    if (submitLabel) this.submitBtn.textContent = submitLabel;
  }

  setDatalist(name: string, values: string[]): void {
    const list = this.lists.get(name);
    if (!list) return;
    list.replaceChildren(...values.map((value) => el("option", { attrs: { value } })));
  }

  open(values?: DialogValues): void {
    this.lastResult = null;
    this.opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.setError("");
    for (const [name, input] of this.inputs) input.value = values?.[name] ?? "";
    if (!this.dialog.open) this.dialog.showModal();
    const first = this.inputs.values().next().value;
    if (first) {
      first.focus();
      first.select();
    } else {
      this.submitBtn.focus();
    }
  }

  ask(values?: DialogValues): Promise<DialogValues | null> {
    return new Promise((resolve) => {
      const finish = () => {
        this.dialog.removeEventListener("close", finish);
        resolve(this.lastResult);
      };
      this.dialog.addEventListener("close", finish);
      this.open(values);
    });
  }

  setError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.classList.toggle("is-visible", Boolean(message));
  }

  private read(): DialogValues {
    const values: DialogValues = {};
    for (const [name, input] of this.inputs) values[name] = input.value.trim();
    return values;
  }

  private addField(field: FieldSpec): void {
    const input = el("input", {
      attrs: {
        name: field.name,
        type: field.type ?? "text",
        placeholder: field.placeholder ?? "",
        autocomplete: field.autocomplete ?? "off",
        spellcheck: field.spellcheck === false ? "false" : "true",
        required: field.required ?? false,
      },
    });
    const label = el("label", {
      class: "field",
      attrs: { "data-field": field.name },
      children: [el("span", { text: field.label }), input],
    });
    this.inputs.set(field.name, input);
    this.form.append(label);
    if (field.datalist) {
      counter += 1;
      const listId = `dlg-list-${field.name}-${counter}`;
      const list = el("datalist", { attrs: { id: listId } });
      input.setAttribute("list", listId);
      this.lists.set(field.name, list);
      this.form.append(list);
    }
  }
}
