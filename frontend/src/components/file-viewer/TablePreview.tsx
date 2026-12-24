import { useState } from 'react';
import { FileX } from 'lucide-react';
import { useAsyncEffect } from '@/hooks/useAsyncEffect';
import { base64ToUint8Array } from '@/utils/base64';
import { EmptyState } from '@/components/ui/shared/EmptyState/EmptyState';
import { SegmentedControl } from '@/components/ui/primitives/SegmentedControl/SegmentedControl';
import type { PreviewProps } from './previews';
import styles from './Preview.module.scss';

interface Sheet {
  name: string;
  rows: string[][];
}

// More rows than anyone reads in a preview; the file has the rest.
const MAX_ROWS = 1000;

async function readSheets(content: string, path: string): Promise<Sheet[]> {
  const XLSX = await import('xlsx');
  const workbook = /\.csv$/i.test(path)
    ? XLSX.read(content, { type: 'string', raw: true })
    : XLSX.read(base64ToUint8Array(content), { type: 'array' });
  return workbook.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils
      .sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, defval: '', blankrows: false })
      .map((row) => row.map(String)),
  })).filter((sheet) => sheet.rows.length > 0);
}

// CSV and Excel files, first row as the header.
export function TablePreview({ content, path }: PreviewProps) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [active, setActive] = useState('0');
  useAsyncEffect(
    async (cancelled) => {
      const loaded = await readSheets(content, path).catch(() => []);
      if (!cancelled()) setSheets(loaded);
    },
    [content, path],
  );

  if (!sheets) return null;
  const sheet = sheets[Number(active)];
  if (!sheet) return <EmptyState icon={FileX} title="No rows to show" />;
  const [header, ...rows] = sheet.rows;

  return (
    <>
      {sheets.length > 1 && (
        <div className={styles.sheets}>
          <SegmentedControl
            options={sheets.map(({ name }, index) => ({ value: String(index), label: name }))}
            value={active}
            onChange={setActive}
            size="sm"
          />
        </div>
      )}
      <table className={styles.table}>
        <thead>
          <tr>
            {header.map((cell, index) => (
              <th key={index}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, MAX_ROWS).map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > MAX_ROWS && (
        <p className={styles.more}>
          First {MAX_ROWS} of {rows.length} rows
        </p>
      )}
    </>
  );
}
