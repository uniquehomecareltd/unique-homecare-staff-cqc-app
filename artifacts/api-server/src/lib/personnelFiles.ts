import { ObjectStorageService, objectStorageClient, signObjectURL } from "./objectStorage";
import { PortalError } from "./portalAccess";
import { sourceMalwareScanner } from "./sourceMalwareScanner";
const storage = new ObjectStorageService();
function location(folder: string, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new PortalError(400, "Invalid document ID.");
  const dir = storage.getPrivateObjectDir().replace(/^\/|\/$/g, "");
  const slash = dir.indexOf("/");
  if (slash < 1) throw new PortalError(503, "Private document storage is unavailable.");
  return { bucketName: dir.slice(0, slash), objectName: `${dir.slice(slash + 1)}/${folder}/${id}` };
}
function file(folder: string, id: string, generation?: string) {
  const { bucketName, objectName } = location(folder, id);
  return objectStorageClient.bucket(bucketName).file(objectName, generation ? { generation } : undefined);
}
// Each folder must also be excluded from generic storage readers (see isPersonnelObjectPath).
export const privateFileStore = (folder: "personnel" | "safeguarding") => ({
  uploadUrl: (id: string) => signObjectURL({ ...location(folder, id), method: "PUT", ttlSec: 300 }),
  async read(id: string, expectedSize: number, expectedGeneration?: string) {
    const [meta] = await file(folder, id).getMetadata();
    const generation = String(meta.generation);
    if (Number(meta.size) !== expectedSize || expectedSize < 1 || expectedSize > 10485760 ||
      (expectedGeneration && generation !== expectedGeneration)) throw new PortalError(423, "The stored original changed or has an invalid size. Upload and scan a fresh version.");
    const pinned = file(folder, id, generation);
    const bytes = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []; let size = 0;
      const stream = pinned.createReadStream({ validation: "crc32c" });
      const timeout = setTimeout(() => stream.destroy(new Error("Document read timed out")), 30_000);
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > expectedSize) stream.destroy(new Error("Document size exceeded"));
        else chunks.push(chunk);
      });
      stream.on("error", e => { clearTimeout(timeout); reject(e); });
      stream.on("end", () => { clearTimeout(timeout); resolve(Buffer.concat(chunks)); });
    });
    if (bytes.length !== expectedSize) throw new PortalError(423, "The document could not be verified.");
    return { bytes, generation };
  },
  async unchanged(id: string, generation: string) {
    const [meta] = await file(folder, id).getMetadata();
    return String(meta.generation) === generation;
  },
  async remove(id: string) { await file(folder, id).delete({ ignoreNotFound: true }); },
});
export const personnelFileStore = privateFileStore("personnel");
export const safeguardingFileStore = privateFileStore("safeguarding");
export function validatePersonnelBytes(bytes: Buffer, contentType: string) {
  if (contentType === "application/pdf") return bytes.subarray(0, 5).toString() === "%PDF-";
  if (contentType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (contentType === "image/jpeg") return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  return false;
}
export const personnelScanner = { scan: (bytes: Buffer) => sourceMalwareScanner.scanSourceBytes(bytes) };
