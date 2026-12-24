import { useMemo } from 'react';
import clsx from 'clsx';
import { useAccountUsage } from '@/hooks/queries/useUsageQueries';
import { useNow } from '@/hooks/useNow';
import { clampPercent, summarizeWindow, windowKey, windowLabels } from '@/utils/planUsage';
import type { UsageDevice } from '@/types/usage.types';
import styles from './PlanUsage.module.scss';

interface Person {
  name: string;
  color: number;
  used: number;
  blocked: boolean;
}

// A device's owner is its first word without a possessive: "Ramon's Laptop"
// and "Ramon Linux" are both Ramon.
function ownerOf(device: string): string {
  return (device.trim().split(/\s+/)[0] ?? device).replace(/['’]s$/i, '');
}

// Each person keeps the color of the device they use most, so the split
// matches the proxy's admin page.
function groupByPerson(devices: UsageDevice[]): Person[] {
  const people = new Map<string, Person>();
  // Each person's biggest single device so far.
  const top = new Map<string, number>();
  for (const device of devices) {
    const name = ownerOf(device.name);
    const key = name.toLowerCase();
    const used = clampPercent(device.used_percent);
    const person = people.get(key) ?? { name, color: device.color, used: 0, blocked: false };
    person.used += used;
    person.blocked ||= device.blocked;
    if (used > (top.get(key) ?? -1)) {
      top.set(key, used);
      person.color = device.color;
    }
    people.set(key, person);
  }
  return [...people.values()].sort((a, b) => b.used - a.used);
}

// The proxy's color slots are 1-based; five tints, then they repeat.
const colorClass = (slot: number) => styles[`color--${(((slot - 1) % 5) + 5) % 5}`];

const formatPercent = (value: number) =>
  `${value < 10 && value > 0 ? value.toFixed(1) : Math.round(value)}%`;

// What the account has left, per limit. A shared plan's week shows who used it:
// one bar with a segment per person. Only for accounts that report usage.
export function PlanUsage({ profileId }: { profileId: string }) {
  const { usage } = useAccountUsage(profileId, Boolean(profileId));
  const people = useMemo(() => groupByPerson(usage?.devices ?? []), [usage?.devices]);
  const now = useNow(30_000);
  if (usage?.status !== 'ok' || usage.windows.length === 0) return null;

  return (
    <section className={styles.usage} aria-label="Plan usage">
      {usage.windows.map((window) => {
        const { used, resetLabel, tone } = summarizeWindow(window, now);
        const { long, short } = windowLabels(window.window_seconds, window.name);
        const sharers = short === 'wk' && !window.name ? people : [];
        return (
          <div key={windowKey(window)} className={styles.window}>
            <div className={styles.row}>
              <span className={styles.name}>{long}</span>
              {resetLabel && <span>resets in {resetLabel}</span>}
              <span className={styles.used}>{Math.round(used)}% used</span>
            </div>
            <div
              className={styles.bar}
              role="meter"
              aria-label={`${long} usage`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(used)}
            >
              {sharers.length > 0 ? (
                sharers.map((person) => (
                  <span
                    key={person.name}
                    className={clsx(styles.segment, colorClass(person.color))}
                    style={{ width: `${Math.min(100, person.used)}%` }}
                  />
                ))
              ) : (
                <span
                  className={clsx(styles.segment, styles[`segment--${tone}`])}
                  style={{ width: `${used}%` }}
                />
              )}
            </div>
            {sharers.length > 0 && (
              <div className={styles.row}>
                {sharers.map((person) => (
                  <span key={person.name} className={styles.person}>
                    <span className={clsx(styles.dot, colorClass(person.color))} />
                    {person.name}
                    <span className={clsx(person.blocked && styles.blocked)}>
                      {formatPercent(person.used)}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
