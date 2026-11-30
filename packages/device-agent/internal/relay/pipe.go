package relay

import (
	"context"
	"errors"
	"sync"
)

// Pipe returns two connected in-memory Conns (tests and in-process simulations).
func Pipe() (Conn, Conn) {
	ab := make(chan Frame, 64)
	ba := make(chan Frame, 64)
	done := make(chan struct{})
	once := &sync.Once{}
	return &pipeConn{in: ba, out: ab, done: done, once: once}, &pipeConn{in: ab, out: ba, done: done, once: once}
}

type pipeConn struct {
	in, out chan Frame
	done    chan struct{}
	once    *sync.Once
}

var ErrPipeClosed = errors.New("pipe closed")

func (p *pipeConn) Read(ctx context.Context) (Frame, error) {
	select {
	case f := <-p.in:
		return f, nil
	case <-p.done:
		return Frame{}, ErrPipeClosed
	case <-ctx.Done():
		return Frame{}, ctx.Err()
	}
}

func (p *pipeConn) Write(ctx context.Context, f Frame) error {
	data := append([]byte(nil), f.Data...)
	select {
	case p.out <- Frame{Binary: f.Binary, Data: data}:
		return nil
	case <-p.done:
		return ErrPipeClosed
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (p *pipeConn) Close(int, string) error {
	p.once.Do(func() { close(p.done) })
	return nil
}
