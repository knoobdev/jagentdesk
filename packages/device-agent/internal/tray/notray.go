//go:build notray

package tray

type Actions struct {
	Stop         func()
	Pause        func(paused bool)
	OpenSettings func()
	OpenActivity func()
	Quit         func()
	Codec        CodecMenu
}

type Tray struct{}

func (t *Tray) Run(a Actions, onReady func()) {
	if onReady != nil {
		onReady()
	}
	select {}
}
func (t *Tray) Quit()                      {}
func (t *Tray) SetControlled(bool, string) {}
func (t *Tray) SetConnection(string)       {}
func (t *Tray) SetPaused(bool)             {}
func (t *Tray) RefreshCodec()              {}

const Available = false
