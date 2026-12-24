import {
  File,
  FileCode,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  type LucideIcon,
} from 'lucide-react';
import clsx from 'clsx';
import styles from './FileIcon.module.scss';

const ICON_BY_EXTENSION: Record<string, LucideIcon> = {
  md: FileText,
  txt: FileText,
  pdf: FileText,
  log: FileText,
  json: FileJson,
  yaml: FileJson,
  yml: FileJson,
  toml: FileJson,
  csv: FileSpreadsheet,
  xls: FileSpreadsheet,
  xlsx: FileSpreadsheet,
  png: FileImage,
  jpg: FileImage,
  jpeg: FileImage,
  gif: FileImage,
  webp: FileImage,
  svg: FileImage,
  ico: FileImage,
};

export interface FileIconProps {
  name: string;
  className?: string;
}

// What kind of file it is, at a glance. The name beside it says the rest.
export function FileIcon({ name, className }: FileIconProps) {
  const dot = name.lastIndexOf('.');
  const Icon = dot < 0 ? File : (ICON_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? FileCode);
  return <Icon aria-hidden className={clsx(styles['file-icon'], className)} />;
}
