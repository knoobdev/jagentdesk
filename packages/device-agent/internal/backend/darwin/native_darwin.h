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
