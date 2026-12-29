import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { parseWordFile } from './excelBackup';
import type { Backup } from './backup';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TXT_MIME = 'text/plain';

/** Where the folder picker opens: Android refuses the top level and Download itself. */
const DOCUMENTS = 'content://com.android.externalstorage.documents/document/primary%3ADocuments';

export type SaveTarget = 'phone' | 'share';

/**
 * Hands a file to the player: a download on the web; on a phone either saved into a folder they
 * pick, or passed to another app. Returns false if they backed out.
 */
async function deliver(filename: string, content: string, encoding: 'base64' | 'utf8', mime: string, to: SaveTarget) {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const data = encoding === 'base64' ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0)) : content;
    const url = URL.createObjectURL(new Blob([data], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }
  if (to === 'phone') {
    let folder: Directory;
    try {
      folder = await Directory.pickDirectoryAsync(Platform.OS === 'android' ? DOCUMENTS : undefined);
    } catch (error) {
      if (/cancel/i.test(String(error))) return false;
      throw error;
    }
    folder.createFile(filename, mime).write(content, { encoding });
    return true;
  }
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create({ intermediates: true });
  file.write(content, { encoding });
  await Sharing.shareAsync(file.uri, {
    mimeType: mime,
    dialogTitle: filename,
    UTI: mime === XLSX_MIME ? 'org.openxmlformats.spreadsheetml.sheet' : 'public.plain-text',
  });
  return true;
}

export const saveExcel = (filename: string, base64: string, to: SaveTarget = 'share') =>
  deliver(filename, base64, 'base64', XLSX_MIME, to);

export const saveTextFile = (filename: string, content: string, to: SaveTarget = 'share') =>
  deliver(filename, content, 'utf8', filename.endsWith('.json') ? 'application/json' : TXT_MIME, to);

export interface PickedImportResult {
  filename: string;
  backup: Backup | null;
}

/** Opens the file picker and reads an Excel, CSV, TXT or backup file. Returns null if nothing was picked. */
export async function pickAndParseWordFile(): Promise<PickedImportResult | null> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const picked = await new Promise<(Blob & { name: string }) | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.xlsx,.xls,.csv,.tsv,.txt,.json';
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.oncancel = () => resolve(null);
      input.click();
    });
    if (!picked) return null;
    return { filename: picked.name, backup: parseWordFile(new Uint8Array(await picked.arrayBuffer()), picked.name) };
  }

  const res = await DocumentPicker.getDocumentAsync({
    type: [
      XLSX_MIME,
      'application/vnd.ms-excel',
      'text/csv',
      'text/tab-separated-values',
      'text/plain',
      'application/json',
      '*/*',
    ],
    copyToCacheDirectory: true,
    multiple: false,
  });

  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  const filename = asset.name ?? '';
  return { filename, backup: parseWordFile(await new File(asset.uri).bytes(), filename) };
}
