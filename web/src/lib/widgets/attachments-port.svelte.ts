import { untrack } from "svelte";
import type { Commands, Notice, UiPorts } from "../commands";
import { uuidv7 } from "../core/id";
import type { Attachments } from "../model/attachments.svelte";
import type { SyncEngine } from "../sync";
import type { AttachmentsPort } from "./editor/attachments/port";

export interface AttachmentsPortDeps {
  engine: SyncEngine;
  commands: Commands;
  attachments: Attachments;
  notify: (n: Notice) => void;
  task: () => string | undefined;
  selectImage: (i: ReturnType<UiPorts["selectedImage"]>) => void;
  selectAttachment: (a: ReturnType<UiPorts["selectedAttachment"]>) => void;
}

/**
 * Builds the task editor's `AttachmentsPort` (M5d A28). Lives in the lazy `task-editor` chunk so
 * the shell's `TaskEditorHost` does not carry it until an editor opens.
 */
export function createAttachmentsPort(d: AttachmentsPortDeps): AttachmentsPort {
  return {
    enabled: () => d.attachments.enabled,
    row: (id) => d.engine.attachment(id),
    local: (id) => d.attachments.local(id),
    rows: () => d.engine.attachments(),
    quota: () => d.attachments.quota,
    load: () => d.attachments.load(),
    watch(id, cb) {
      const on = () =>
        $effect.root(() => {
          $effect(() => {
            d.engine.attachment(id);
            d.attachments.local(id);
            untrack(cb);
          });
        });
      let stop: (() => void) | undefined = on();
      void d.attachments.load().then((ok) => ok && stop && (stop(), (stop = on())));
      return () => void (stop?.(), (stop = undefined));
    },
    url: (id, r) => d.attachments.url(id, r),
    ingest: (file, extra) => d.attachments.ingest({ file, ...extra, taskId: extra?.taskId ?? d.task()! }),
    task: d.task,
    append(id, markdown) {
      const t = d.engine.tasks.get(id);
      return (
        !!t &&
        !t.deletedAt &&
        d.commands.run("task.setDescription", {
          id,
          md: t.descriptionMd === "" ? markdown : `${t.descriptionMd}\n\n${markdown}`,
          session: uuidv7(),
        }) === "ran"
      );
    },
    notify: (message) => d.notify({ message, tone: "error" }),
    pickFiles: (accept) =>
      new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        if (accept === "image") input.accept = "image/*";
        input.onchange = () => resolve([...(input.files ?? [])]);
        input.oncancel = () => resolve([]);
        input.click();
      }),
    retry: (id) => d.attachments.retry(id),
    selectImage: d.selectImage,
    selectAttachment: d.selectAttachment,
  };
}
