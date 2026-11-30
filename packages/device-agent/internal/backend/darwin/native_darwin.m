#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ApplicationServices/ApplicationServices.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <dlfcn.h>
#include "native_darwin.h"

int jad_displays(jad_display *out, int max) {
	CGDirectDisplayID ids[16];
	uint32_t n = 0;
	if (CGGetActiveDisplayList(16, ids, &n) != kCGErrorSuccess) return 0;
	int count = 0;
	for (uint32_t i = 0; i < n && count < max; i++) {
		CGRect b = CGDisplayBounds(ids[i]);
		CGDisplayModeRef mode = CGDisplayCopyDisplayMode(ids[i]);
		int pw = (int)CGDisplayPixelsWide(ids[i]), ph = (int)CGDisplayPixelsHigh(ids[i]);
		if (mode) {
			pw = (int)CGDisplayModeGetPixelWidth(mode);
			ph = (int)CGDisplayModeGetPixelHeight(mode);
			CGDisplayModeRelease(mode);
		}
		out[count] = (jad_display){ids[i], b.origin.x, b.origin.y, b.size.width, b.size.height, pw, ph, ids[i] == CGMainDisplayID()};
		count++;
	}
	return count;
}

static int copy_rgba(CGImageRef img, unsigned char **out, int *outW, int *outH, int *stride) {
	size_t w = CGImageGetWidth(img), h = CGImageGetHeight(img);
	unsigned char *buf = malloc(w * h * 4);
	if (!buf) return 2;
	CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
	CGContextRef ctx = CGBitmapContextCreate(buf, w, h, 8, w * 4, cs, kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big);
	CGColorSpaceRelease(cs);
	if (!ctx) { free(buf); return 2; }
	CGContextDrawImage(ctx, CGRectMake(0, 0, w, h), img);
	CGContextRelease(ctx);
	*out = buf; *outW = (int)w; *outH = (int)h; *stride = (int)(w * 4);
	return 0;
}

typedef CGImageRef (*create_image_fn)(CGDirectDisplayID);

int jad_capture(uint32_t display, int x, int y, int w, int h, unsigned char **out, int *outW, int *outH, int *stride) {
	if (!CGPreflightScreenCaptureAccess()) return 1;
	__block CGImageRef image = NULL;
	if (@available(macOS 14.0, *)) {
		dispatch_semaphore_t sem = dispatch_semaphore_create(0);
		__block SCDisplay *target = nil;
		[SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *error) {
			for (SCDisplay *d in content.displays) {
				if (d.displayID == display) target = d;
			}
			dispatch_semaphore_signal(sem);
		}];
		if (dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) != 0 || target == nil) return 2;
		CGRect pts = CGDisplayBounds(display);
		CGDisplayModeRef mode = CGDisplayCopyDisplayMode(display);
		double scale = 1;
		if (mode) { scale = (double)CGDisplayModeGetPixelWidth(mode) / pts.size.width; CGDisplayModeRelease(mode); }
		SCContentFilter *filter = [[SCContentFilter alloc] initWithDisplay:target excludingWindows:@[]];
		SCStreamConfiguration *cfg = [[SCStreamConfiguration alloc] init];
		cfg.sourceRect = CGRectMake(x / scale, y / scale, w / scale, h / scale);
		cfg.width = w;
		cfg.height = h;
		cfg.showsCursor = YES;
		cfg.captureResolution = SCCaptureResolutionBest;
		dispatch_semaphore_t done = dispatch_semaphore_create(0);
		[SCScreenshotManager captureImageWithFilter:filter configuration:cfg completionHandler:^(CGImageRef img, NSError *error) {
			if (img) image = CGImageRetain(img);
			dispatch_semaphore_signal(done);
		}];
		if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) != 0) return 2;
	} else {
		// macOS 13: CGDisplayCreateImage still exists at runtime; the macOS 15
		// SDK marks it unavailable, so resolve it dynamically.
		create_image_fn fn = (create_image_fn)dlsym(RTLD_DEFAULT, "CGDisplayCreateImage");
		if (!fn) return 2;
		CGImageRef full = fn(display);
		if (!full) return 2;
		image = CGImageCreateWithImageInRect(full, CGRectMake(x, y, w, h));
		CGImageRelease(full);
	}
	if (!image) return 2;
	int rc = copy_rgba(image, out, outW, outH, stride);
	CGImageRelease(image);
	return rc;
}

void jad_mouse(int type, double x, double y, int button, int clickState) {
	CGEventRef e = CGEventCreateMouseEvent(NULL, (CGEventType)type, CGPointMake(x, y), (CGMouseButton)button);
	if (!e) return;
	if (clickState > 0) CGEventSetIntegerValueField(e, kCGMouseEventClickState, clickState);
	CGEventPost(kCGHIDEventTap, e);
	CFRelease(e);
}

void jad_scroll(int dy, int dx) {
	CGEventRef e = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitLine, 2, dy, dx);
	if (!e) return;
	CGEventPost(kCGHIDEventTap, e);
	CFRelease(e);
}

void jad_key(uint16_t code, int down, uint64_t flags) {
	CGEventRef e = CGEventCreateKeyboardEvent(NULL, (CGKeyCode)code, down != 0);
	if (!e) return;
	CGEventSetFlags(e, (CGEventFlags)flags);
	CGEventPost(kCGHIDEventTap, e);
	CFRelease(e);
}

void jad_unicode(const uint16_t *chars, int n) {
	// The window server accepts up to 20 UTF-16 units per event.
	for (int i = 0; i < n; i += 20) {
		int len = n - i < 20 ? n - i : 20;
		for (int down = 1; down >= 0; down--) {
			CGEventRef e = CGEventCreateKeyboardEvent(NULL, 0, down);
			if (!e) return;
			CGEventSetFlags(e, 0);
			CGEventKeyboardSetUnicodeString(e, len, chars + i);
			CGEventPost(kCGHIDEventTap, e);
			CFRelease(e);
		}
	}
}

bool jad_screen_permission(void) { return CGPreflightScreenCaptureAccess(); }
bool jad_accessibility_permission(void) { return AXIsProcessTrusted(); }

void jad_request_permissions(void) {
	if (!CGPreflightScreenCaptureAccess()) CGRequestScreenCaptureAccess();
	NSDictionary *opts = @{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES};
	AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)opts);
}

static NSString *ax_string(AXUIElementRef el, CFStringRef attr) {
	CFTypeRef v = NULL;
	if (AXUIElementCopyAttributeValue(el, attr, &v) != kAXErrorSuccess || !v) return nil;
	NSString *s = nil;
	if (CFGetTypeID(v) == CFStringGetTypeID()) s = [(__bridge NSString *)v copy];
	else if (CFGetTypeID(v) == CFNumberGetTypeID()) s = [(__bridge NSNumber *)v stringValue];
	CFRelease(v);
	return s;
}

static bool ax_bool(AXUIElementRef el, CFStringRef attr, bool *out) {
	CFTypeRef v = NULL;
	if (AXUIElementCopyAttributeValue(el, attr, &v) != kAXErrorSuccess || !v) return false;
	bool ok = CFGetTypeID(v) == CFBooleanGetTypeID();
	if (ok) *out = CFBooleanGetValue(v);
	CFRelease(v);
	return ok;
}

static NSMutableDictionary *ax_node(AXUIElementRef el, NSString *app, int depth, int *budget) {
	if (*budget <= 0 || depth > 40) return nil;
	(*budget)--;
	NSMutableDictionary *n = [NSMutableDictionary dictionary];
	n[@"role"] = ax_string(el, kAXRoleAttribute) ?: @"";
	NSString *title = ax_string(el, kAXTitleAttribute);
	NSString *desc = ax_string(el, kAXDescriptionAttribute);
	NSString *name = title.length ? title : desc;
	if (name.length) n[@"name"] = name;
	NSString *subrole = ax_string(el, kAXSubroleAttribute);
	NSString *value = nil;
	if (![subrole isEqualToString:@"AXSecureTextField"]) value = ax_string(el, kAXValueAttribute);
	else value = @"••••";
	if (value.length) n[@"value"] = value.length > 2000 ? [value substringToIndex:2000] : value;
	n[@"app"] = app;
	CFTypeRef pos = NULL, size = NULL;
	if (AXUIElementCopyAttributeValue(el, kAXPositionAttribute, &pos) == kAXErrorSuccess && pos &&
	    AXUIElementCopyAttributeValue(el, kAXSizeAttribute, &size) == kAXErrorSuccess && size) {
		CGPoint p; CGSize s;
		if (AXValueGetValue(pos, kAXValueCGPointType, &p) && AXValueGetValue(size, kAXValueCGSizeType, &s)) {
			n[@"x"] = @(p.x); n[@"y"] = @(p.y); n[@"w"] = @(s.width); n[@"h"] = @(s.height);
		}
	}
	if (pos) CFRelease(pos);
	if (size) CFRelease(size);
	bool b;
	if (ax_bool(el, kAXFocusedAttribute, &b) && b) n[@"focused"] = @YES;
	if (ax_bool(el, kAXEnabledAttribute, &b)) n[@"enabled"] = @(b);
	CFTypeRef kids = NULL;
	if (AXUIElementCopyAttributeValue(el, kAXChildrenAttribute, &kids) == kAXErrorSuccess && kids) {
		NSMutableArray *arr = [NSMutableArray array];
		for (id k in (__bridge NSArray *)kids) {
			NSMutableDictionary *c = ax_node((__bridge AXUIElementRef)k, app, depth + 1, budget);
			if (c) [arr addObject:c];
		}
		if (arr.count) n[@"children"] = arr;
		CFRelease(kids);
	}
	return n;
}

char *jad_ax_tree(int maxNodes, int focusedOnly) {
	@autoreleasepool {
		if (!AXIsProcessTrusted()) return NULL;
		NSMutableArray *apps = [NSMutableArray array];
		int budget = maxNodes;
		NSRunningApplication *front = [[NSWorkspace sharedWorkspace] frontmostApplication];
		NSMutableArray *list = [NSMutableArray array];
		if (front) [list addObject:front];
		if (!focusedOnly) {
			for (NSRunningApplication *a in [[NSWorkspace sharedWorkspace] runningApplications]) {
				if (a.activationPolicy == NSApplicationActivationPolicyRegular && !a.hidden && ![a isEqual:front]) [list addObject:a];
			}
		}
		for (NSRunningApplication *a in list) {
			if (budget <= 0) break;
			AXUIElementRef app = AXUIElementCreateApplication(a.processIdentifier);
			AXUIElementSetMessagingTimeout(app, 0.5);
			NSString *name = a.localizedName ?: @"";
			NSMutableDictionary *node = [NSMutableDictionary dictionaryWithDictionary:@{@"role": @"application", @"name": name, @"app": name}];
			CFTypeRef wins = NULL;
			NSMutableArray *children = [NSMutableArray array];
			if (AXUIElementCopyAttributeValue(app, kAXWindowsAttribute, &wins) == kAXErrorSuccess && wins) {
				for (id w in (__bridge NSArray *)wins) {
					NSMutableDictionary *c = ax_node((__bridge AXUIElementRef)w, name, 1, &budget);
					if (c) [children addObject:c];
				}
				CFRelease(wins);
			}
			CFRelease(app);
			if (children.count) { node[@"children"] = children; [apps addObject:node]; }
		}
		NSData *json = [NSJSONSerialization dataWithJSONObject:apps options:0 error:nil];
		if (!json) return NULL;
		char *out = malloc(json.length + 1);
		memcpy(out, json.bytes, json.length);
		out[json.length] = 0;
		return out;
	}
}

void jad_cursor_pos(double *x, double *y) {
	CGEventRef e = CGEventCreate(NULL);
	CGPoint p = CGEventGetLocation(e);
	CFRelease(e);
	*x = p.x; *y = p.y;
}

int jad_cursor_image(unsigned char **out, int *w, int *h, double *hotX, double *hotY, double *scale, uint64_t *hash) {
	@autoreleasepool {
		NSCursor *c = [NSCursor currentSystemCursor];
		if (c == nil) return 1;
		NSImage *img = c.image;
		NSSize pts = img.size;
		CGImageRef cg = [img CGImageForProposedRect:NULL context:nil hints:nil];
		if (cg == NULL || pts.width <= 0) return 1;
		size_t pw = CGImageGetWidth(cg), ph = CGImageGetHeight(cg);
		if (pw == 0 || ph == 0 || pw > 256 || ph > 256) return 1;
		unsigned char *buf = calloc(pw * ph, 4);
		CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
		CGContextRef ctx = CGBitmapContextCreate(buf, pw, ph, 8, pw * 4, cs, kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
		CGColorSpaceRelease(cs);
		if (ctx == NULL) { free(buf); return 1; }
		CGContextDrawImage(ctx, CGRectMake(0, 0, pw, ph), cg);
		CGContextRelease(ctx);
		uint64_t hsh = 1469598103934665603ULL;
		for (size_t i = 0; i < pw * ph * 4; i++) {
			unsigned char a = buf[(i / 4) * 4 + 3];
			if (i % 4 != 3 && a != 0 && a != 255) buf[i] = (unsigned char)(buf[i] * 255 / a);
			hsh = (hsh ^ buf[i]) * 1099511628211ULL;
		}
		*out = buf; *w = (int)pw; *h = (int)ph;
		*scale = (double)pw / pts.width;
		*hotX = c.hotSpot.x * *scale; *hotY = c.hotSpot.y * *scale;
		*hash = hsh;
		return 0;
	}
}

long jad_clip_count(void) {
	@autoreleasepool { return (long)[NSPasteboard generalPasteboard].changeCount; }
}

char *jad_clip_read(void) {
	@autoreleasepool {
		NSString *s = [[NSPasteboard generalPasteboard] stringForType:NSPasteboardTypeString];
		if (s == nil) return NULL;
		return strdup(s.UTF8String);
	}
}

int jad_clip_write(const char *utf8) {
	@autoreleasepool {
		NSPasteboard *pb = [NSPasteboard generalPasteboard];
		[pb clearContents];
		return [pb setString:[NSString stringWithUTF8String:utf8] forType:NSPasteboardTypeString] ? 0 : 1;
	}
}
