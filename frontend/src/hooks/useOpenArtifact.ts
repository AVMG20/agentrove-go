import { useUIStore } from '@/store/uiStore';
import type { Artifact } from '@/types/artifact.types';

// What the artifact view shows without an explicit pick: the latest edit.
export function latestArtifact(artifacts: Artifact[] | undefined): Artifact | undefined {
  return artifacts?.reduce<Artifact | undefined>(
    (latest, a) => (!latest || a.updated_at > latest.updated_at ? a : latest),
    undefined,
  );
}

// The artifact on screen in this chat (null: none). Without an explicit pick
// that is the latest, which callers pass in.
export const useOpenArtifactId = (chatId: string, fallbackId?: string): string | null =>
  useUIStore((s) =>
    s.view === 'artifact' ? (s.artifactByChat[chatId] ?? fallbackId ?? null) : null,
  );
