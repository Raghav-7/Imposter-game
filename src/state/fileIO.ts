import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { parseAnyTextImport, parseExcelWorkbook } from './excelBackup';
import type { Backup } from './backup';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TXT_MIME = 'text/plain';

/** Saves and shares a real `.xlsx` Excel file on Android (or downloads it directly on Web). */
export async function saveAndShareExcel(filename: string, base64: string): Promise<void> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: XLSX_MIME });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create({ intermediates: true });
  file.write(base64, { encoding: 'base64' });
  await Sharing.shareAsync(file.uri, {
    mimeType: XLSX_MIME,
    dialogTitle: filename,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
}

/** Saves and shares a simple `.txt` word list file on Android (or downloads it directly on Web). */
export async function saveAndShareTextFile(filename: string, content: string): Promise<void> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const blob = new Blob([content], { type: `${TXT_MIME};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  const file = new File(Paths.cache, filename);
  if (file.exists) file.delete();
  file.create({ intermediates: true });
  file.write(content, { encoding: 'utf8' });
  await Sharing.shareAsync(file.uri, {
    mimeType: TXT_MIME,
    dialogTitle: filename,
    UTI: 'public.plain-text',
  });
}

export interface PickedImportResult {
  filename: string;
  backup: Backup | null;
}

/** Opens the native Android/Web file picker and smartly parses `.xlsx`, `.xls`, `.csv`, `.tsv`, `.txt`, or `.json`. */
export async function pickAndParseWordFile(): Promise<PickedImportResult | null> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.xlsx,.xls,.csv,.tsv,.txt,.json';
      input.onchange = () => {
        const picked = input.files?.[0];
        if (!picked) {
          resolve(null);
          return;
        }
        const lower = picked.name.toLowerCase();
        const reader = new FileReader();
        if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
          reader.onload = () => {
            if (reader.result instanceof ArrayBuffer) {
              resolve({ filename: picked.name, backup: parseExcelWorkbook(new Uint8Array(reader.result), 'array') });
            } else {
              resolve({ filename: picked.name, backup: null });
            }
          };
          reader.readAsArrayBuffer(picked);
        } else {
          reader.onload = () => {
            resolve({
              filename: picked.name,
              backup: typeof reader.result === 'string' ? parseAnyTextImport(reader.result) : null,
            });
          };
          reader.readAsText(picked, 'utf-8');
        }
      };
      input.click();
    });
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
  const lower = (asset.name ?? '').toLowerCase();
  const file = new File(asset.uri);

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const base64 = await file.base64();
    return { filename: asset.name, backup: parseExcelWorkbook(base64, 'base64') };
  }

  // Try text first; if binary Excel was picked without extension, fall back to base64 XLSX parsing.
  try {
    const text = await file.text();
    const parsed = parseAnyTextImport(text);
    if (parsed) return { filename: asset.name, backup: parsed };
  } catch {
    // Fall through to Excel binary check
  }
  const base64 = await file.base64();
  return { filename: asset.name, backup: parseExcelWorkbook(base64, 'base64') };
}
