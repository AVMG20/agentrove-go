import { useMemo } from 'react';
import clsx from 'clsx';
import { useAccountUsage } from '@/hooks/queries/useUsageQueries';
import { useNow } from '@/hooks/useNow';
import { clampPercent, mainWindow, summarizeWindow } from '@/utils/planUsage';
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

const WEEK_SECONDS = 7 * 24 * 3600;

// What's left of the account's week, and on a shared plan who used the rest.
// Only for accounts that report usage.
export function PlanUsage({ profileId }: { profileId: string }) {
  const { usage } = useAccountUsage(profileId, Boolean(profileId));
  const people = useMemo(() => groupByPerson(usage?.devices ?? []), [usage?.devices]);
  const now = useNow(30_000);
  const window = usage?.status === 'ok' ? mainWindow(usage.windows) : null;
  if (!window) return null;

  const { used, left, resetLabel, tone, rolledOver } = summarizeWindow(window, now);
  const isWeek = window.window_seconds === WEEK_SECONDS;
  const sharers = isWeek && !rolledOver ? people : [];
  return (
    <section className={styles.usage} aria-label="Plan usage">
      <div className={styles.head}>
        <span className={clsx(styles.left, styles[`left--${tone}`])}>{left}%</span>
        <span className={styles.caption}>{isWeek ? 'left this week' : 'left'}</span>
        {resetLabel && <span className={styles.reset}>resets in {resetLabel}</span>}
      </div>
      {/* Reads like a tank: what's left on the left, eaten into from the right. */}
      <div
        className={styles.bar}
        role="meter"
        aria-label="Plan left"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={left}
      >
        <span className={clsx(styles.rest, styles[`rest--${tone}`])} />
        {sharers.length > 0
          ? [...sharers]
              .reverse()
              .map((person) => (
                <span
                  key={person.name}
                  className={clsx(styles.segment, colorClass(person.color))}
                  style={{ width: `${Math.min(100, person.used)}%` }}
                  title={`${person.name} used ${formatPercent(person.used)}`}
                />
              ))
          : used > 0 && <span className={styles.segment} style={{ width: `${used}%` }} />}
      </div>
      {sharers.length > 0 && (
        <ul className={styles.people} aria-label="Used by">
          {sharers.map((person) => (
            <li key={person.name} className={styles.person}>
              <span aria-hidden className={clsx(styles.dot, colorClass(person.color))} />
              {person.name}
              <span className={clsx(styles.share, person.blocked && styles.blocked)}>
                {formatPercent(person.used)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
