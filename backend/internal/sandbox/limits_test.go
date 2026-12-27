package sandbox

import "testing"

func TestBoxLimitsFollowTheHost(t *testing.T) {
	const gb = 1 << 30
	for _, c := range []struct{ limit, host, want int64 }{
		{8 * gb, 64 * gb, 8 * gb},
		{8 * gb, 8 * gb, 6 * gb}, // the whole host is no limit at all
		{0, 8 * gb, 6 * gb},
		{8 * gb, 0, 8 * gb}, // the host didn't say
	} {
		if got := boxMemory(c.limit, c.host); got != c.want {
			t.Errorf("boxMemory(%d, %d) = %d, want %d", c.limit, c.host, got, c.want)
		}
	}
	for _, c := range []struct {
		quota int64
		cores int
		want  int64
	}{{-1, 4, 300000}, {-1, 1, 200000}, {-1, 0, 200000}, {150000, 4, 150000}, {0, 4, 0}} {
		if got := boxCPUQuota(c.quota, 100000, c.cores); got != c.want {
			t.Errorf("boxCPUQuota(%d, %d cores) = %d, want %d", c.quota, c.cores, got, c.want)
		}
	}
}
