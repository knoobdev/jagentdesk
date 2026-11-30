package update

import (
	"archive/zip"
	"bytes"
	"testing"
)

func zipWith(t *testing.T, name string, body []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, _ := zw.Create("pkg/" + name)
	_, _ = w.Write(body)
	zw.Close()
	return buf.Bytes()
}
