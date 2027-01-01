import { t } from "../../../core/i18n";
import type { Attachment } from "../../../core/pb/todopia/sync/v1/entities_pb";
import { UPLOAD_READY } from "../../../model/attachment";
import { originalUrl, STILL_UPLOADING } from "./open";
import type { AttachmentsPort } from "./port";
import { Player, type PlayerOptions } from "./player";
import { spoken } from "./view";

// The voice note's body (M5d spec §8.2): the `Player`, named "Voice note, 42 seconds". It plays from
// this device's copy when there is one (the file just recorded, or the prefetched original of a note
// up to 5 MB), else from `/api/attachments/{id}/original` once the upload is ready; before that it
// says the note is still uploading, and never asks for a URL that would 404.

function optionsOf(id: string, port: AttachmentsPort | null, row: Attachment): PlayerOptions {
  return {
    label: t("Voice note, {spoken}", { spoken: spoken(row.durationMs) }),
    durationMs: row.durationMs,
    waveform: row.waveform.length > 0 ? row.waveform : undefined,
    async source() {
      const local = port?.local(id)?.objectUrl ?? (await port?.url(id, "o"));
      if (local) return local;
      if (port?.row(id)?.uploadState === UPLOAD_READY) return originalUrl(id);
      port?.notify(STILL_UPLOADING);
      return undefined;
    },
    failed: () => port?.notify(t("This voice note can't be played on this device")),
  };
}

/** A player for the row of the voice note `id`. */
export const createVoice = (id: string, port: AttachmentsPort | null, row: Attachment): Player => new Player(optionsOf(id, port, row));

/** The row changed: the player redraws its name, length and bars. */
export const updateVoice = (player: Player, id: string, port: AttachmentsPort | null, row: Attachment): void => player.set(optionsOf(id, port, row));
