package agentstream

import (
	"fmt"
	"strings"
	"testing"
)

func TestReadLines(t *testing.T) {
	defer func(n int) { maxLine = n }(maxLine)
	maxLine = 3 << 20
	long := strings.Repeat("a", 2<<20) // longer than the read buffer
	var got []string
	ReadLines(strings.NewReader("one\n\n"+long+"\n"+strings.Repeat("b", 5<<20)+"\nafter\nlast"), func(b []byte) {
		got = append(got, string(b))
	})
	want := []string{"one\n", "\n", long + "\n", "after\n", "last"}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("got %d lines, want the oversized one skipped and the rest intact", len(got))
	}
}
