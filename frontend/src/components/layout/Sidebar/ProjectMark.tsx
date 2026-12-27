import clsx from 'clsx';
import {
  FOLDER_COLORS,
  folderColorClass,
  folderColorKey,
  folderIcon,
  isDefaultFolderIcon,
} from './folderAppearance';
import styles from './ProjectMark.module.scss';

interface ProjectMarkProps {
  name: string;
  // Folder presets (folderAppearance.ts); absent ones follow from the name.
  icon?: string | null;
  color?: string | null;
  className?: string;
}

// "agentrove-go" -> "AG", "bitbox" -> "BI".
function projectInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

function colorFor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return FOLDER_COLORS[hash % FOLDER_COLORS.length].key;
}

// A project's small square: its picked icon, else its initials, in its color.
export function ProjectMark({ name, icon, color, className }: ProjectMarkProps) {
  const Icon = isDefaultFolderIcon(icon) ? null : folderIcon(icon);
  return (
    <span
      aria-hidden
      className={clsx(
        styles.mark,
        folderColorClass(folderColorKey(color) ?? colorFor(name)),
        className,
      )}
    >
      {Icon ? <Icon className={styles.icon} /> : projectInitials(name)}
    </span>
  );
}
