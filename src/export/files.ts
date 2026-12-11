import { Share } from 'react-native';
import DataSenseNative from '../../modules/datasense-native';
import { buildXlsx, toBase64, type Sheet } from './xlsx';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type ExportResult = { kind: 'file'; name: string; uri: string } | { kind: 'text' };

/**
 * Cria o ficheiro Excel e guarda-o em Transferências (Android 10+), abrindo a partilha com o ficheiro.
 * Sem suporte (Android antigo, web), partilha o CSV como texto.
 */
export async function exportWorkbook(fileName: string, sheets: Sheet[], csvFallback: string): Promise<ExportResult> {
  if (DataSenseNative) {
    try {
      const uri = await DataSenseNative.saveFile(fileName, XLSX_MIME, toBase64(buildXlsx(sheets)));
      DataSenseNative.shareFile(uri, XLSX_MIME, 'Exportar DataSense');
      return { kind: 'file', name: fileName, uri };
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== 'ERR_UNSUPPORTED') throw e;
    }
  }
  await Share.share({ title: fileName.replace(/\.xlsx$/, '.csv'), message: csvFallback });
  return { kind: 'text' };
}

export function openExported(uri: string): boolean {
  return DataSenseNative?.openFile(uri, XLSX_MIME) ?? false;
}
