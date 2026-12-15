import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Saves or shares a generated file cleanly across Native iPadOS (Capacitor Share Sheet ->
 * "Save to Files", AirDrop, Zotero, GoodNotes), iPad Safari PWA, and Desktop browsers.
 */
export async function exportOrShareFile(params: {
  fileName: string;
  mimeType: string;
  data: string | ArrayBuffer;
  title?: string;
}): Promise<void> {
  const { fileName, mimeType, data, title } = params;

  if (Capacitor.isNativePlatform()) {
    if (typeof data === "string") {
      const written = await Filesystem.writeFile({
        path: fileName,
        data,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: title ?? fileName,
        url: written.uri,
        dialogTitle: title ?? `Export ${fileName}`,
      });
      return;
    } else {
      const written = await Filesystem.writeFile({
        path: fileName,
        data: arrayBufferToBase64(data),
        directory: Directory.Cache,
      });
      await Share.share({
        title: title ?? fileName,
        url: written.uri,
        dialogTitle: title ?? `Export ${fileName}`,
      });
      return;
    }
  }

  const blob =
    typeof data === "string"
      ? new Blob([data], { type: mimeType })
      : new Blob([data], { type: mimeType });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
