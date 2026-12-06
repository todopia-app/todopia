// The public surface of `lib/blob` (M5d spec §6.2, §6.3, A17): the device store, the attachments HTTP
// client, the attachment URLs and the preview maker. Imported only by `model/attachments-effects.ts`
// (lazy, the `attachments-effects` chunk); the shell takes `name.ts` alone (the account controller's wipe).
export { BLOBS_DB, deleteBlobsDatabase, openBlobs, type BlobsDb, type FailReason, type LocalRecord, type Rendition } from "./db";
export { blobClient, blobUsage, putBlob, type BlobClient, type BlobError, type BlobResult, type Presigned, type XhrLike } from "./client";
export { makePreview, probeSize, type PreviewResult } from "./preview";
export { originalUrl, previewUrl } from "./urls";
