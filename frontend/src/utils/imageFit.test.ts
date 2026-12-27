import { describe, expect, it } from 'vitest';
import { fitScale } from './imageFit';

const stage = { width: 1000, height: 500 };

describe('fitScale', () => {
  it('shows the whole image without blowing it up', () => {
    expect(fitScale({ width: 2000, height: 1000 }, stage)).toBe(0.5);
    expect(fitScale({ width: 1000, height: 1000 }, stage)).toBe(0.5);
    expect(fitScale({ width: 40, height: 40 }, stage)).toBe(1);
  });

  it('fits a page-long screenshot to the width, to scroll through', () => {
    expect(fitScale({ width: 1250, height: 9000 }, stage)).toBe(0.8);
  });

  it('waits for sizes it does not know yet', () => {
    expect(fitScale({ width: 100, height: 100 }, { width: 0, height: 0 })).toBe(1);
  });
});
