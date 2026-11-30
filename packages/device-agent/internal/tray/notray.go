//go:build notray

package tray

type Actions struct {
	Stop         func()
	Pause        func(paused bool)
	OpenSettings func()
	OpenActivity func()
	Quit         func()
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

const Available = false
