// Package tray is the menu-bar / system-tray icon: status, a red indicator
// while controlled, Stop, Pause control, settings and activity.
package tray

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"runtime"
)

// iconPNG draws the agent glyph: a monitor outline, red-filled while controlled.
func iconPNG(controlled bool, size int) []byte {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	fg := color.NRGBA{0x1d, 0x1d, 0x1f, 0xff}
	if runtime.GOOS != "darwin" {
		fg = color.NRGBA{0x0a, 0x66, 0xff, 0xff}
	}
	red := color.NRGBA{0xd7, 0x00, 0x15, 0xff}
	m := size / 8
	for y := m; y < size-2*m; y++ {
		for x := m / 2; x < size-m/2; x++ {
			edge := y < m+2 || y >= size-2*m-2 || x < m/2+2 || x >= size-m/2-2
			if edge {
				img.Set(x, y, fg)
			} else if controlled {
				img.Set(x, y, red)
			}
		}
	}
	for x := size/2 - m; x < size/2+m; x++ { // stand
		for y := size - 2*m; y < size-m; y++ {
			img.Set(x, y, fg)
		}
	}
	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

// icon returns bytes in the format the platform tray wants (ICO on Windows).
func icon(controlled bool) []byte {
	p := iconPNG(controlled, 32)
	if runtime.GOOS != "windows" {
		return p
	}
	// ICO container with one embedded PNG (Windows Vista+).
	var buf bytes.Buffer
	_ = binary.Write(&buf, binary.LittleEndian, []uint16{0, 1, 1})
	buf.Write([]byte{32, 32, 0, 0})
	_ = binary.Write(&buf, binary.LittleEndian, []uint16{1, 32})
	_ = binary.Write(&buf, binary.LittleEndian, []uint32{uint32(len(p)), 22})
	buf.Write(p)
	return buf.Bytes()
}
