#include <stdint.h>
#include <stdbool.h>

typedef struct {
	uint32_t id;
	double x, y, w, h;      // points
	int pixelW, pixelH;
	int main;
} jad_display;

int jad_displays(jad_display *out, int max);
// Captures a region (pixels, relative to the display) as RGBA. Returns 0 on
// success; *out is malloc'd (caller frees). 1 = no permission, 2 = failure.
int jad_capture(uint32_t display, int x, int y, int w, int h, unsigned char **out, int *outW, int *outH, int *stride);
void jad_mouse(int type, double x, double y, int button, int clickState);
void jad_scroll(int dy, int dx);
void jad_key(uint16_t code, int down, uint64_t flags);
void jad_unicode(const uint16_t *chars, int n);
bool jad_screen_permission(void);
bool jad_accessibility_permission(void);
void jad_request_permissions(void);
// JSON array of window trees; caller frees.
char *jad_ax_tree(int maxNodes, int focusedOnly);
// Pointer location in global points (top-left origin).
void jad_cursor_pos(double *x, double *y);
// Current system cursor as straight-alpha RGBA (caller frees *out), hotspot in image pixels and
// image pixels per point. Returns 0 on success. *hash identifies the image.
int jad_cursor_image(unsigned char **out, int *w, int *h, double *hotX, double *hotY, double *scale, uint64_t *hash);
long jad_clip_count(void);
// UTF-8 text on the general pasteboard; caller frees; NULL = no text.
char *jad_clip_read(void);
int jad_clip_write(const char *utf8);
