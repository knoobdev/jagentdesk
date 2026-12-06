import { parseSchemaText } from "../figma/live/kiwi.js";
import { withPresenceSchema } from "./fake-presence.js";

// A neutral subset of the Kiwi schema Figma's multiplayer server sends in its first frame, with
// Figma's field names (as craft-libs' `.fig` tests and figma-kiwi-protocol's notes use them). Tests
// and the fake multiplayer server use it; the product reads whatever schema the server sends.

export const FAKE_MULTIPLAYER_SCHEMA_TEXT = `
enum MessageType JOIN_START NODE_CHANGES USER_CHANGES JOIN_END SIGNAL
enum NodePhase CREATED REMOVED
enum NodeType NONE DOCUMENT CANVAS FRAME GROUP VECTOR STAR LINE ELLIPSE RECTANGLE REGULAR_POLYGON ROUNDED_RECTANGLE TEXT SYMBOL INSTANCE
enum PaintType SOLID GRADIENT_LINEAR GRADIENT_RADIAL IMAGE
enum BlendMode NORMAL MULTIPLY
enum StackMode NONE HORIZONTAL VERTICAL
struct GUID uint sessionID, uint localID
struct Color float r, float g, float b, float a
struct Vector float x, float y
struct Matrix float m00, float m01, float m02, float m10, float m11, float m12
message ParentIndex GUID guid, string position
message Paint PaintType type, Color color, float opacity, bool visible, BlendMode blendMode
message FontName string family, string style, string postscript
message TextData string characters
message NodeChange GUID guid, NodePhase phase, ParentIndex parentIndex, NodeType type, string name, bool visible, float opacity, Vector size, Matrix transform, Paint[] fillPaints, Paint[] strokePaints, float strokeWeight, float cornerRadius, float fontSize, FontName fontName, TextData textData, StackMode stackMode, float stackSpacing, float stackHorizontalPadding, float stackVerticalPadding, float stackPaddingRight, float stackPaddingBottom
message Message MessageType type, uint sessionID, uint ackID, uint64 sentTimestamp, NodeChange[] nodeChanges
`;

export function fakeMultiplayerSchema() {
  return parseSchemaText(withPresenceSchema(FAKE_MULTIPLAYER_SCHEMA_TEXT));
}
