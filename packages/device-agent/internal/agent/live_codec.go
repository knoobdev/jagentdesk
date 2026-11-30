package agent

import (
	"context"
	"sync"
	"time"
)

// Moving running H.264 streams to JPEG when the owner turns OpenH264 off (ADR-0077 §2): the
// stream ends and starts again as JPEG under the same id and session. The daemon keeps the
// stream (a device.live.frame on an H.264 stream switches it to JPEG) and the app's viewers switch
// codec on the first JPEG frame, so the person keeps watching without asking again.

type jpegRestart struct {
	// ctx is the session's: a restart after the session ended does nothing.
	ctx   context.Context
	start func()
}

// videoAckGrace lets the acks of H.264 packets still in flight come back before the JPEG stream
// starts its own numbering under the same id (acks of the old numbering would otherwise count
// against the new stream's window).
const videoAckGrace = 500 * time.Millisecond

// rememberJPEG keeps how to restart stream id as JPEG; entries of ended streams are dropped.
func (l *Local) rememberJPEG(ctx context.Context, id string, start func()) {
	l.liveMu.Lock()
	defer l.liveMu.Unlock()
	if l.jpegRestarts == nil {
		l.jpegRestarts = map[string]jpegRestart{}
	}
	for k := range l.jpegRestarts {
		if _, ok := l.live[k]; !ok {
			delete(l.jpegRestarts, k)
		}
	}
	l.jpegRestarts[id] = jpegRestart{ctx: ctx, start: start}
}

// MoveVideoToJPEG ends every H.264 stream and restarts it as JPEG. It returns how many streams
// it moved, after they restarted.
func (l *Local) MoveVideoToJPEG() int {
	type move struct {
		id string
		ls *liveStream
		r  jpegRestart
	}
	var moves []move
	l.liveMu.Lock()
	for id, ls := range l.live {
		if ls.video == nil {
			continue
		}
		// A stream without a restart (none is kept for H.264 started another way) just ends.
		moves = append(moves, move{id, ls, l.jpegRestarts[id]})
		delete(l.jpegRestarts, id)
	}
	l.liveMu.Unlock()
	var wg sync.WaitGroup
	for _, m := range moves {
		// Cancels the encoder's goroutines; the encode goroutine closes the encoder between
		// frames, never during one.
		l.stopOwnLive(m.id, m.ls)
		if m.r.start == nil {
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			select {
			case <-time.After(videoAckGrace):
			case <-m.r.ctx.Done():
				return
			}
			l.liveMu.Lock()
			taken := l.live[m.id] != nil // a live.start of the daemon got there first
			l.liveMu.Unlock()
			if !taken && m.r.ctx.Err() == nil {
				m.r.start()
			}
		}()
	}
	wg.Wait()
	return len(moves)
}
