package owner

import (
	"bytes"
	"encoding/json"
	"io"
)

type jsonBody struct{ v any }

func (j *jsonBody) reader() io.Reader {
	if j == nil {
		return nil
	}
	b, _ := json.Marshal(j.v)
	return bytes.NewReader(b)
}
